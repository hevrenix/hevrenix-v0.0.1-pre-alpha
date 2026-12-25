import { createHash, hkdfSync, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { SignJWT, jwtVerify } from 'jose'
import { getCookie } from 'hono/cookie'
import type { Context } from 'hono'
import { z } from 'zod'
import {isRole} from '../../lib/roles'

const encoder = new TextEncoder()

export {accountRoles} from '../../lib/roles'

export function hasAccountRole(role: string) {
  return isRole(role)
}

export function validateAuthConfig() {
  const value = process.env.JWT_SECRET
  if (!value) {
    throw new Error('JWT_SECRET is not defined')
  }
  if (process.env.NODE_ENV === 'production' && (value.trim().length < 32 || value.trim().startsWith('change-this-'))) {
    throw new Error('Configure a private JWT_SECRET of at least 32 characters')
  }
}

function secret() {
  validateAuthConfig()
  return encoder.encode(process.env.JWT_SECRET)
}

export async function signAccessToken(payload: Record<string, unknown>) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(secret())
}

export async function verifyToken(token: string) {
  const result = await jwtVerify(token, secret(), { algorithms: ['HS256'], requiredClaims: ['exp', 'iat'] })
  return result.payload
}

// A password check grants only the right to submit a second factor, never API access.
function challengeKey() {
  return new Uint8Array(hkdfSync('sha256', secret(), '', 'erp-login-challenge-v1', 32))
}

export function signLoginChallenge(user: { id: string; updatedAt: Date }, tenantId: string) {
  return new SignJWT({ tenantId, version: user.updatedAt.toISOString() })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setAudience('erp-login-challenge')
    .setIssuedAt()
    .setExpirationTime('3m')
    .sign(challengeKey())
}

export async function verifyLoginChallenge(token: string) {
  const result = await jwtVerify(token, challengeKey(), {
    audience: 'erp-login-challenge', algorithms: ['HS256'], requiredClaims: ['sub', 'exp', 'iat'],
  }).catch(() => null)
  const parsed = z.object({ sub: z.uuid(), tenantId: z.uuid(), version: z.string() }).safeParse(result?.payload)
  return parsed.success ? parsed.data : null
}

const claimsSchema = z.object({ id: z.uuid(), tenantId: z.uuid(), sid: z.uuid() })

export async function accessClaims(token: string) {
  const parsed = claimsSchema.safeParse(await verifyToken(token).catch(() => null))
  return parsed.success ? parsed.data : null
}

// Cache only within this request. The session and current role are still checked in the DB.
export async function requestClaims(c: Context) {
  const cached = c.get('accessClaims')
  if (cached !== undefined) return cached
  const token = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? getCookie(c, 'erp_token')
  const claims = token ? await accessClaims(token) : null
  c.set('accessClaims', claims)
  return claims
}

export function refreshDigest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createRefreshToken() {
  return randomBytes(48).toString('hex')
}

const pbkdf2Async = promisify(pbkdf2)

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const hash = await pbkdf2Async(password, salt, 100000, 64, 'sha512')
  return `${salt}:${hash.toString('hex')}`
}

export async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) {
    return false
  }

  const nextHash = await pbkdf2Async(password, salt, 100000, 64, 'sha512')
  const storedHash = Buffer.from(hash, 'hex')
  if (storedHash.length !== nextHash.length) {
    return false
  }

  return timingSafeEqual(nextHash, storedHash)
}
