import { createHash, hkdfSync, randomBytes } from 'node:crypto'
import { EncryptJWT, jwtDecrypt } from 'jose'
import { Secret, TOTP } from 'otpauth'
import QRCode from 'qrcode'
import type { users } from '../db/schema'

export type FactorState = Pick<typeof users.$inferSelect, 'id' | 'mfaSecret' | 'mfaLastCounter' | 'mfaRecoveryHashes'>

function encryptionKey() {
  const key = process.env.MFA_ENCRYPTION_KEY
  if (key && /^[a-f0-9]{64}$/i.test(key)) return Buffer.from(key, 'hex')
  if (!key && process.env.NODE_ENV !== 'production' && process.env.JWT_SECRET) {
    return new Uint8Array(hkdfSync('sha256', process.env.JWT_SECRET, '', 'erp-dev-mfa-v1', 32))
  }
  return null
}

export function mfaAvailable() {
  return encryptionKey() !== null
}

function seal(userId: string, secret: string, setup?: { sid: string; version: string }) {
  const key = encryptionKey()
  if (!key) throw new Error('MFA key unavailable')
  const jwt = new EncryptJWT({ secret, ...setup })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setAudience(setup ? 'mfa-setup' : 'mfa-secret')
    .setSubject(userId)
    .setIssuedAt()
  if (setup) jwt.setExpirationTime('10m')
  return jwt.encrypt(key)
}

async function open(userId: string, token: string, setup?: { sid: string; version: string }) {
  const key = encryptionKey()
  if (!key) return null
  const decrypted = await jwtDecrypt(token, key, {
    subject: userId,
    audience: setup ? 'mfa-setup' : 'mfa-secret',
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
    requiredClaims: setup ? ['exp', 'iat'] : ['iat'],
  }).catch(() => null)
  const payload = decrypted?.payload
  if (!payload || typeof payload.secret !== 'string') return null
  if (setup && (setup.sid !== payload.sid || setup.version !== payload.version)) return null
  return payload.secret
}

export async function createEnrollment(user: { id: string; email: string; updatedAt: Date }, sid: string) {
  const authenticator = new TOTP({ issuer: 'HEVRENIX', label: user.email, secret: new Secret({ size: 20 }) })
  const secret = authenticator.secret.base32
  return {
    secret,
    qr: await QRCode.toDataURL(authenticator.toString(), { width: 240, margin: 3 }),
    ticket: await seal(user.id, secret, { sid, version: user.updatedAt.toISOString() }),
  }
}

function validCounter(secret: string, token: string, lastCounter?: number | null) {
  if (!/^\d{6}$/.test(token)) return null
  const authenticator = new TOTP({ secret })
  const timestamp = Date.now()
  const delta = authenticator.validate({ token, timestamp, window: 1, afterCounter: lastCounter ?? undefined })
  return delta === null ? null : authenticator.counter({ timestamp }) + delta
}

export async function confirmEnrollment(user: { id: string; updatedAt: Date }, sid: string, ticket: string, code: string) {
  const secret = await open(user.id, ticket, { sid, version: user.updatedAt.toISOString() })
  if (!secret) return null
  const counter = validCounter(secret, code)
  if (counter === null) return null
  return { mfaSecret: await seal(user.id, secret), mfaLastCounter: counter }
}

function recoveryDigest(code: string) {
  return createHash('sha256').update(code.replace(/[\s-]/g, '').toUpperCase()).digest('hex')
}

export function newRecoveryCodes() {
  const codes = Array.from({ length: 8 }, () => randomBytes(10).toString('hex').toUpperCase().match(/.{4}/g)!.join('-'))
  return { codes, hashes: codes.map(recoveryDigest) }
}

// Apply the returned change under the same user row lock that issues the session.
export async function verifyFactor(user: FactorState, code: string) {
  if (!user.mfaSecret) return null
  if (/^\d{6}$/.test(code)) {
    const secret = await open(user.id, user.mfaSecret)
    if (!secret) return null
    const counter = validCounter(secret, code, user.mfaLastCounter)
    return counter === null ? null : { mfaLastCounter: counter }
  }
  const hash = recoveryDigest(code)
  const hashes = user.mfaRecoveryHashes ?? []
  if (!hashes.includes(hash)) return null
  return { mfaRecoveryHashes: hashes.filter(value => value !== hash) }
}
