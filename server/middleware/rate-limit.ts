import { Redis } from '@upstash/redis'
import { Ratelimit } from '@upstash/ratelimit'
import { createMiddleware } from 'hono/factory'
import { clientAddress } from '../lib/request'
import { fail } from '../lib/http'
import { requestClaims } from '../lib/auth'

type Bucket = { count: number; resetAt: number }

const memoryBuckets = new Map<string, Bucket>()

function memoryLimit(key: string, max: number, windowMs: number) {
  const now = Date.now()
  const bucket = memoryBuckets.get(key)
  if (!bucket || bucket.resetAt < now) {
    if (memoryBuckets.size > 10_000) {
      for (const [existingKey, existing] of memoryBuckets) {
        if (existing.resetAt < now) memoryBuckets.delete(existingKey)
      }
    }
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  if (bucket.count >= max) {
    return false
  }
  bucket.count += 1
  return true
}

const redis = process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  ? Redis.fromEnv() : null

function limiter(max: number, minutes: number) {
  const upstash = redis ? new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(max, `${minutes} m`),
  }) : null
  return async (key: string) => {
    if (upstash) return (await upstash.limit(key)).success
    return memoryLimit(key, max, minutes * 60_000)
  }
}

const allowRequest = limiter(60, 1)
const allowAuth = limiter(5, 15)

export const rateLimitMiddleware = createMiddleware(async (c, next) => {
  const claims = await requestClaims(c)
  const identity = claims ? `user:${claims.id}` : `ip:${clientAddress(c) ?? 'anonymous'}`
  // Checking or ending a session must work even when a dashboard refresh fills the data quota.
  const scope = c.req.path === '/api/auth/me' ? 'session'
    : c.req.path === '/api/auth/logout' ? 'logout'
    : ['/api/products/counter','/api/wholesale/lookup'].includes(c.req.path) ? 'counter' : 'data'
  const key = `${scope}:${identity}`
  const success = await allowRequest(key)
  if (!success) return fail(c, 429, 'Too many requests')
  await next()
})

export const authRateLimit = createMiddleware(async (c, next) => {
  const scope = c.req.path.endsWith('/refresh') ? 'refresh'
    : c.req.path.endsWith('/login/verify') ? 'login-factor' : 'login'
  const success = await allowAuth(`auth:${scope}:${clientAddress(c) ?? 'anonymous'}`)
  if (!success) return fail(c, 429, 'Too many login attempts')
  await next()
})

export const mfaRateLimit = createMiddleware(async (c, next) => {
  if (c.req.method !== 'GET' && !await allowAuth(`factor:${c.get('user')?.id}:${c.req.path}`)) {
    return fail(c, 429, 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar deneyin.')
  }
  await next()
})
