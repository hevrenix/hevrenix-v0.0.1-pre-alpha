import { backup } from './lib/backup'
import { uploadBackup } from './lib/remote-backup'
import { remind } from './lib/reminders'
import { istanbulDate } from '../lib/data/follow-up'
import { serve } from '@hono/node-server'
import type { IncomingMessage } from 'node:http'
import cron from 'node-cron'
import { and, eq } from 'drizzle-orm'
import { WebSocketServer, type WebSocket } from 'ws'
import { app } from './app'
import { db } from './db/client'
import { invoices, users } from './db/schema'
import { activeSession } from './middleware/auth'
import {isStaff} from '../lib/roles'
import { validateAuthConfig } from './lib/auth'
import { validateAppOrigin } from './lib/request'
import { eventBus } from './lib/event-bus'
import { escapeHtml } from './lib/html'
import { logger } from './lib/logger'
import { sendQueuedMail } from './lib/queue'
import { notifyUser, registerClient, unregisterClient } from './lib/ws'

const port = Number(process.env.PORT ?? 3001)
validateAuthConfig()
if (process.env.NODE_ENV === 'production') {
  validateAppOrigin(process.env.APP_ORIGIN ?? 'http://localhost:3000')
}

eventBus.on('invoice.created', ({ invoiceId, userId }) => {
  if (!userId) {
    return
  }

  notifyUser(userId, 'invoice.created', { invoiceId })
})

eventBus.on('invoice.paid', async ({ invoiceId, amount, userId }) => {
  if (userId) {
    notifyUser(userId, 'invoice.paid', { invoiceId, amount })
  }

  logger.info(`Invoice paid: ${invoiceId} (${amount})`)
})

eventBus.on('quotation.accepted', ({ quotationId, invoiceId, userId }) => {
  if (!userId) {
    return
  }

  notifyUser(userId, 'quotation.accepted', { quotationId, invoiceId })
})

eventBus.on('purchase.received', ({ purchaseId, userId }) => {
  if (!userId) {
    return
  }

  notifyUser(userId, 'purchase.received', { purchaseId })
})

eventBus.on('stock.low', async ({ productId, qty, threshold, tenantId }) => {
  if (!tenantId) return
  const admins = await db.select().from(users).where(and(eq(users.role, 'admin'), eq(users.tenantId, tenantId)))
  const html = `
    <p>Kritik stok bildirimi olustu.</p>
    <p>Urun: ${escapeHtml(productId)}</p>
    <p>Mevcut stok: ${escapeHtml(qty)}</p>
    <p>Esik deger: ${escapeHtml(threshold)}</p>
  `

  await Promise.all(
    admins
      .filter((admin) => admin.active)
      .map((admin) =>
        sendQueuedMail({
          to: admin.email,
          subject: `Kritik stok uyarisi - ${productId}`,
          html,
        }),
      ),
  )
})

const schedule = { timezone: 'Europe/Istanbul', noOverlap: true }
cron.schedule('0 8 * * *', async () => {
  await remind().catch(() => logger.error('Vade hatırlatma görevi başarısız'))
}, schedule)
if (process.env.BACKUP_DIR !== '') {
  cron.schedule('0 2 * * *', async () => {
    const file = await backup().catch(() => logger.error('Yerel yedekleme başarısız'))
    if (file) {
      try {
        if (await uploadBackup(file)) logger.info('Şifreli uzak yedek aktarıldı')
      } catch {
        logger.error('Uzak yedek aktarılamadı. Yerel yedek korundu.')
      }
    }
  }, schedule)
}

cron.schedule('0 * * * *', async () => {
  const today = istanbulDate()
  const overdueInvoices = await db
    .select()
    .from(invoices)
    .where(eq(invoices.status, 'sent'))

  await Promise.all(
    overdueInvoices
      .filter((invoice) => invoice.dueDate < today)
      .map((invoice) =>
        db
          .update(invoices)
          .set({ status: 'overdue', updatedAt: new Date() })
          .where(and(eq(invoices.id, invoice.id), eq(invoices.status, 'sent'))),
      ),
  )
})

const server = serve({ fetch: app.fetch, port }, () => {
  logger.info(`ERP API -> http://localhost:${port}`)
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 })

function readCookie(req: IncomingMessage, name: string) {
  const raw = req.headers.cookie
  if (!raw) {
    return undefined
  }

  return raw
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

async function authorizeUpgrade(req: IncomingMessage) {
  const origin = req.headers.origin
  if (origin && origin !== (process.env.APP_ORIGIN ?? 'http://localhost:3000')) return null
  const token =
    readCookie(req, 'erp_token') ??
    req.headers.authorization?.replace('Bearer ', '')

  if (!token) {
    return null
  }

  try {
    const user = await activeSession(token)
    return user&&!isStaff(user.role) ? {id:user.id, token} : null
  } catch {
    return null
  }
}

server.on('upgrade', async (req, socket, head) => {
  const path = req.url?.split('?', 1)[0]
  if (path !== '/api/ws' && path !== '/ws') {
    socket.destroy()
    return
  }

  const session = await authorizeUpgrade(req)
  if (!session) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
    socket.destroy()
    return
  }

  const userId = session.id
  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    ws.on('error', () => ws.terminate())
    const timer = setInterval(async () => {
      if (!await activeSession(session.token).catch(() => null)) ws.close(1008)
    }, 30000)
    ws.once('close', () => clearInterval(timer))
    registerClient(userId, ws as unknown as WebSocket)
    ws.send(JSON.stringify({ event: 'ws.connected', data: { userId } }))

    ws.on('close', () => {
      unregisterClient(userId, ws as unknown as WebSocket)
    })
  })
})
