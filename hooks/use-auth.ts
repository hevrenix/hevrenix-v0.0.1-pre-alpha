'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { api, getSessionSignal, setApiSession } from '@/lib/api/client'
import {isRole,type AccountRole} from '@/lib/roles'

export type DemoUser = {
  id: string
  name: string
  email: string
  role: AccountRole
  tenantId: string
  initials: string
}

function toInitials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

function mapUser(payload: unknown): DemoUser | null {
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const raw = payload as Record<string, unknown>
  const { id, email, tenantId, role } = raw
  if (
    typeof id !== 'string' || !id.trim() ||
    typeof email !== 'string' || !email.trim() ||
    typeof tenantId !== 'string' || !tenantId.trim() ||
    !isRole(role)
  ) {
    return null
  }

  const name = String(raw.name ?? 'Demo Kullanici')

  return {
    id,
    name,
    email,
    role,
    tenantId,
    initials: toInitials(name),
  }
}

type AuthState = {
  currentUser: DemoUser | null
  isReady: boolean
  sessionVersion: number
  logoutFailed: boolean
}

const initialState: AuthState = {
  currentUser: null,
  isReady: false,
  sessionVersion: 0,
  logoutFailed: false,
}

const sessionKey = 'erp-lite-session-change'
const logoutKey = 'erp-lite-logout-unconfirmed'
let authState = initialState
let sessionChannel: BroadcastChannel | null = null
let pendingSessionRequest: Promise<void> | null = null
const authListeners = new Set<() => void>()

function notifyOtherTabs() {
  try {
    window.localStorage.setItem(sessionKey, crypto.randomUUID?.() ?? String(Date.now()))
  } catch {
    sessionChannel?.postMessage({ logoutFailed: authState.logoutFailed })
  }
}

function updateSession(
  currentUser: DemoUser | null,
  { isReady = true, forceReset = false, logoutFailed = false } = {},
) {
  const previous = authState.currentUser
  const changed = forceReset || previous?.id !== currentUser?.id ||
    previous?.tenantId !== currentUser?.tenantId || previous?.role !== currentUser?.role

  if (!changed && authState.isReady === isReady && authState.logoutFailed === logoutFailed &&
      previous?.name === currentUser?.name && previous?.email === currentUser?.email) return

  authState = {
    currentUser,
    isReady,
    logoutFailed,
    sessionVersion: authState.sessionVersion + (changed ? 1 : 0),
  }
  if (changed) {
    pendingSessionRequest = null
    setApiSession(currentUser, currentUser ? endSession : undefined)
  }
  authListeners.forEach((listener) => listener())
}

function markLogoutFailed(failed: boolean) {
  try {
    if (failed) {
      window.localStorage.setItem(logoutKey, '1')
      return
    }
    window.localStorage.removeItem(logoutKey)
  } catch {
    // A full or disabled localStorage can still leave valid session cookies.
  }
  try {
    if (failed || hasLogoutCookie()) {
      document.cookie = `${logoutKey}=1; Path=/; SameSite=Strict; Max-Age=${failed ? 2_592_000 : 0}`
    }
  } catch {
    // Preserve the block in memory even if persistent storage is disabled.
  }
}

function hasLogoutCookie() {
  return document.cookie.split(';').some((cookie) => cookie.trim() === `${logoutKey}=1`)
}

// A failed logout can leave valid HttpOnly cookies. Never restore them via /me.
function blockUnconfirmedSession() {
  let blocked = authState.logoutFailed
  try {
    blocked = hasLogoutCookie() || window.localStorage.getItem(logoutKey) === '1'
  } catch {
    // Use this tab's state.
  }
  if (blocked) updateSession(null, { logoutFailed: true })
  return blocked
}

function endSession() {
  updateSession(null, { forceReset: true })
  notifyOtherTabs()
}

async function logout() {
  const signal = getSessionSignal()
  try {
    const result = await api.post<{ success: boolean }>('/auth/logout', {}, AbortSignal.timeout(10_000))
    if (signal.aborted) return false
    if (result?.success !== true) throw new Error('Çıkış doğrulanamadı.')
    markLogoutFailed(false)
    endSession()
    return true
  } catch {
    if (!signal.aborted) {
      markLogoutFailed(true)
      updateSession(null, { logoutFailed: true })
      notifyOtherTabs()
    }
    return false
  }
}

function subscribeAuth(listener: () => void) {
  authListeners.add(listener)
  return () => {
    authListeners.delete(listener)
  }
}

async function refreshSession() {
  if (blockUnconfirmedSession()) return
  if (pendingSessionRequest) {
    return pendingSessionRequest
  }

  const signal = getSessionSignal()
  pendingSessionRequest = api
    .get<unknown>('/auth/me')
    .then((user) => {
      if (!signal.aborted && !blockUnconfirmedSession()) updateSession(mapUser(user))
    })
    .catch(() => {
      if (!signal.aborted && !authState.isReady) updateSession(null)
    })
    .finally(() => {
      if (!signal.aborted) pendingSessionRequest = null
    })

  return pendingSessionRequest
}

// Install once at the app root, not once per component consuming useAuth.
export function useSessionSync() {
  useEffect(() => {
    function revalidate() {
      if ((authState.currentUser || authState.logoutFailed) && document.visibilityState === 'visible') {
        void refreshSession()
      }
    }
    function syncSession() {
      updateSession(null, { isReady: false, forceReset: true })
      void refreshSession()
    }
    function onStorage(event: StorageEvent) {
      if (event.key === sessionKey && !blockUnconfirmedSession()) syncSession()
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted && !blockUnconfirmedSession()) syncSession()
    }
    if (typeof BroadcastChannel !== 'undefined') {
      sessionChannel = new BroadcastChannel(sessionKey)
      sessionChannel.onmessage = ({ data }) => {
        if (data?.logoutFailed) updateSession(null, { logoutFailed: true })
        else syncSession()
      }
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('focus', revalidate)
    document.addEventListener('visibilitychange', revalidate)
    const timer = window.setInterval(revalidate, 60_000)
    return () => {
      sessionChannel?.close()
      sessionChannel = null
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('focus', revalidate)
      document.removeEventListener('visibilitychange', revalidate)
      window.clearInterval(timer)
    }
  }, [])
}

export function useAuth() {
  const state = useSyncExternalStore(subscribeAuth, () => authState, () => initialState)

  useEffect(() => {
    if (!authState.isReady && !pendingSessionRequest) {
      void refreshSession()
    }
  }, [])

  return useMemo(
    () => ({
      currentUser: state.currentUser,
      isReady: state.isReady,
      logoutFailed: state.logoutFailed,
      sessionVersion: state.sessionVersion,
      isAuthenticated: Boolean(state.currentUser),
      isAdmin: state.currentUser?.role === 'admin',
      isManager: ['admin', 'manager'].includes(state.currentUser?.role ?? ''),
      login: async (tenantSlug: string, email: string, password: string, factor?: { challenge: string; code: string }) => {
        try {
          const result = await api.post<{ user?: unknown; requiresMfa?: boolean; challenge?: string }>(
            factor ? '/auth/login/verify' : '/auth/login', factor ?? {tenantSlug, email, password},
          )
          if (result.requiresMfa && result.challenge) return { ok: false as const, challenge: result.challenge }
          const user = mapUser(result.user)
          if (!user) {
            if (!blockUnconfirmedSession()) endSession()
            return {
              ok: false as const,
              message: 'Oturum bilgisi okunamadi.',
            }
          }
          markLogoutFailed(false)
          updateSession(user, { forceReset: true })
          notifyOtherTabs()
          return { ok: true as const, user }
        } catch (error) {
          return {
            ok: false as const,
            message:
              error instanceof Error ? error.message : 'E-posta veya sifre hatali.',
          }
        }
      },
      logout,
    }),
    [state],
  )
}
