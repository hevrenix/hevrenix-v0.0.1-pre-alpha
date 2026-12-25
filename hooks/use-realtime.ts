'use client'

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/hooks/use-auth'
import {isStaff} from '@/lib/roles'

type RealtimePayload = {
  event?: string
}

function resolveRealtimeUrl() {
  if (typeof window === 'undefined') {
    return null
  }

  const configured = process.env.NEXT_PUBLIC_WS_URL?.trim()
  if (configured) {
    return `${configured.replace(/\/$/, '')}/ws`
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const isLocalhost = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  const host = isLocalhost ? `${window.location.hostname}:3001` : window.location.host
  return `${protocol}//${host}/ws`
}

export function useRealtime() {
  const queryClient = useQueryClient()
  const { isAuthenticated,currentUser } = useAuth()

  useEffect(() => {
    if (!isAuthenticated||isStaff(currentUser?.role)) return
    const url = resolveRealtimeUrl()
    if (!url) {
      return
    }

    const ws = new WebSocket(url)

    ws.onmessage = (event) => {
      let payload: RealtimePayload
      try {
        payload = JSON.parse(event.data)
      } catch {
        return
      }
      const invoiceCreated = payload?.event === 'invoice.created' || payload?.event === 'quotation.accepted'
      if (invoiceCreated || payload?.event === 'invoice.paid') {
        void queryClient.invalidateQueries({ queryKey: ['invoices'] })
        void queryClient.invalidateQueries({ queryKey: ['current-accounts'] })
      }

      if (invoiceCreated || payload?.event === 'stock.low' || payload?.event === 'purchase.received') {
        void queryClient.invalidateQueries({ queryKey: ['products'] })
      }
    }

    ws.onerror = () => {
      ws.close()
    }

    return () => {
      ws.onmessage = null
      ws.close()
    }
  }, [isAuthenticated, currentUser?.role, queryClient])
}
