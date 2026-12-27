import { Hono } from 'hono'
import { and, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { requireActiveAccount } from '../lib/account'
import { products, purchaseOrderLines, purchaseOrders, warehouses } from '../db/schema'
import { invalidate, tenantCachePattern } from '../lib/cache'
import { eventBus } from '../lib/event-bus'
import { insertWithGeneratedId, nextDocumentId } from '../lib/ids'
import { positiveQuantity, price, stockQuantity, taxRate } from '../lib/inventory'
import { createStockInForPurchaseOrder } from '../lib/rules'
import { created, fail, ok, pagination } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { istanbulDate } from '../../lib/data/follow-up'
import { planOrder, type Suggestion } from '../../lib/reorder'

const purchaseStatus = z.enum(['draft','ordered','partial','received','cancelled'])
const referenceId = z.string().trim().min(1).max(20).nullish()
const lineSchema = z.object({
  id: z.string().optional(),
  productId: referenceId,
  product: z.string().trim().min(1).max(255),
  quantity: positiveQuantity,
  unitPrice: price,
  taxRate: taxRate.default(20),
  receivedQty: stockQuantity.optional(),
})

const purchaseSchema = z.object({
  currentAccountId: referenceId,
  supplier: z.string().trim().min(1).max(255),
  orderDate: z.iso.date(),
  expectedDate: z.union([z.iso.date(), z.literal('').transform(() => null)]).nullish(),
  status: purchaseStatus.default('draft'),
  note: z.string().optional().nullable(),
  warehouseId: referenceId,
  lines: z.array(lineSchema).min(1).max(500),
})

const receiptSchema = z.object({
  lines: z.array(z.object({ lineId: z.string().trim().min(1), receivedQty: stockQuantity })).max(500),
})

async function notifyReceipt(id: string, tenantId: string, userId?: string) {
  await invalidate(tenantCachePattern('products:list', tenantId))
  await invalidate(tenantCachePattern('stock:summary', tenantId))
  eventBus.emit('purchase.received', { purchaseId: id, userId })
}

export const purchaseOrdersRoutes = new Hono()

purchaseOrdersRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  const status = c.req.query('status')
  const search = c.req.query('search')
  const { page, limit, offset } = pagination(c)
  const filters: SQL[] = [
    tenantId ? eq(purchaseOrders.tenantId, tenantId) : undefined,
    status ? eq(purchaseOrders.status, status) : undefined,
    search ? ilike(purchaseOrders.supplier, `%${search}%`) : undefined,
  ].filter((filter): filter is SQL => filter !== undefined)
  const [items, countResult] = await Promise.all([
    db
      .select()
      .from(purchaseOrders)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<string>`count(*)` })
      .from(purchaseOrders)
      .where(filters.length ? and(...filters) : undefined),
  ])
  const lines = items.length
    ? await db
        .select()
        .from(purchaseOrderLines)
        .where(inArray(purchaseOrderLines.purchaseOrderId, items.map((item) => item.id)))
    : []
  const total = Number(countResult[0]?.count ?? 0)
  return ok(
    c,
    items.map((item) => ({
      ...item,
      lines: lines
        .filter((line) => line.purchaseOrderId === item.id)
        .sort((a, b) => a.lineOrder - b.lineOrder)
        .map((line) => ({
          id: line.id,
          productId: line.productId,
          product: line.product,
          qty: Number(line.quantity),
          unitPrice: Number(line.unitPrice),
          taxRate: Number(line.taxRate),
          receivedQty: Number(line.receivedQty ?? 0),
        })),
    })),
    { total, page, limit, pages: Math.ceil(total / limit) },
  )
})

purchaseOrdersRoutes.get('/suggestions', requireRole('admin', 'manager'), async c => {
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c, 403, 'İşletme gerekli.')
  const period = z.object({
    days: z.coerce.number().int().min(1).max(365).default(30),
    horizon: z.coerce.number().int().min(1).max(180).default(14),
  }).safeParse(c.req.query())
  if (!period.success) return fail(c, 400, 'Geçersiz gün sayısı.')
  const { days, horizon } = period.data
  const today = istanbulDate()
  const from = new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10)
  const rows = await db.execute(sql`
    with sales as (
      select l.product_id, sum(l.quantity - coalesce((i.wholesale->'returned'->>l.product_id)::numeric,0)) sold
      from invoices i join invoice_lines l on l.invoice_id=i.id
      where i.tenant_id=${tenant} and i.status in ('sent','paid','overdue')
        and i.issue_date between ${from}::date and ${today}::date
      group by l.product_id
    ), balances as (
      select product_id, sum(case when type='out' then -qty else qty end) stock
      from stock_movements where tenant_id=${tenant} group by product_id
    ), inbound as (
      select l.product_id, sum(l.quantity-coalesce(l.received_qty,0)) incoming,
        bool_or(o.expected_date < ${today}::date) late
      from purchase_orders o join purchase_order_lines l on l.purchase_order_id=o.id
      where o.tenant_id=${tenant} and o.status in ('ordered','partial')
        and l.quantity > coalesce(l.received_qty,0)
      group by l.product_id
    )
    select p.id,p.name,p.sku,p.unit,p.cost_price,p.tax_rate,p.reorder_point,
      concat_ws(' ',p.brand,p.barcode,p.part->>'makerCode',p.part->>'oem') codes,
      p.part->>'shelf' shelf,s.sold,b.stock,a.incoming,a.late
    from products p left join sales s on s.product_id=p.id
      left join balances b on b.product_id=p.id left join inbound a on a.product_id=p.id
    where p.tenant_id=${tenant} and p.status='active'
      and (s.sold>0 or p.reorder_point>coalesce(b.stock,0))
  `)
  const suggestions: Suggestion[] = []
  for (const r of rows) {
    const demand = { unit: String(r.unit), stock: Number(r.stock), minimum: Number(r.reorder_point),
      sold: Number(r.sold), incoming: Number(r.incoming) }
    const plan = planOrder(demand, days, horizon)
    if (!plan.shortage) continue
    suggestions.push({ ...demand, ...plan, id: String(r.id), name: String(r.name), sku: String(r.sku),
      codes: String(r.codes), shelf: String(r.shelf ?? ''), cost: Number(r.cost_price),
      tax: Number(r.tax_rate), late: !!r.late })
  }
  suggestions.sort((a,b) => Number(b.stock <= 0) - Number(a.stock <= 0)
    || (a.coverage ?? Infinity) - (b.coverage ?? Infinity) || a.sku.localeCompare(b.sku,'tr'))
  return ok(c, { from, today, suggestions })
})

purchaseOrdersRoutes.get('/:id', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  const [purchase] = await db
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.id, id),
        ...(tenantId ? [eq(purchaseOrders.tenantId, tenantId)] : []),
      ),
    )
  if (!purchase) return fail(c, 404, 'Purchase order not found')
  const lines = await db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, id))
  return ok(c, {
    ...purchase,
    lines: lines
      .sort((a, b) => a.lineOrder - b.lineOrder)
      .map((line) => ({
        id: line.id,
        productId: line.productId,
        product: line.product,
        qty: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        taxRate: Number(line.taxRate),
        receivedQty: Number(line.receivedQty ?? 0),
      })),
  })
})

purchaseOrdersRoutes.post('/', requireRole('admin', 'manager'), validate(purchaseSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof purchaseSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  const userId = c.get('user')?.id
  if (body.expectedDate && body.expectedDate < body.orderDate) {
    return fail(c, 422, 'Beklenen teslim tarihi sipariş tarihinden önce olamaz.')
  }
  const lines = body.lines.map(line => ({
    ...line,
    receivedQty: line.receivedQty ?? (body.status === 'received' ? line.quantity : 0),
  }))
  const hasReceipt = lines.some(line => line.receivedQty > 0)
  const receiptStatus = lines.every(line => line.receivedQty === line.quantity)
    ? 'received'
    : hasReceipt ? 'partial' : null
  if (lines.some(line => line.receivedQty > line.quantity) ||
    (receiptStatus ? body.status !== receiptStatus : ['partial', 'received'].includes(body.status))) {
    return fail(c, 422, 'Invalid received quantities')
  }
  if (body.warehouseId) {
    const [warehouse] = await db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.id, body.warehouseId), eq(warehouses.tenantId, tenantId), eq(warehouses.active, true)))
    if (!warehouse) {
      return fail(c, 404, 'Warehouse not found')
    }
  }
  const productIds = [...new Set(lines.flatMap(line => line.productId ? [line.productId] : []))]
  if (productIds.length) {
    const matches = await db
      .select({ id: products.id })
      .from(products)
      .where(and(inArray(products.id, productIds), eq(products.tenantId, tenantId)))
    if (matches.length !== productIds.length) {
      return fail(c, 404, 'Product not found')
    }
  }
  const id = await insertWithGeneratedId(
    async () =>
      (await db
        .select({ id: purchaseOrders.id })
        .from(purchaseOrders)
        .where(tenantId ? eq(purchaseOrders.tenantId, tenantId) : undefined)).map((item) => item.id),
    (ids) => nextDocumentId(ids, 'SPA', tenantId),
    (nextId) => db.transaction(async (tx) => {
      await requireActiveAccount(tx, tenantId, body.currentAccountId)
      await tx.insert(purchaseOrders).values({
        id: nextId,
        tenantId,
        createdBy: userId,
        currentAccountId: body.currentAccountId,
        supplier: body.supplier,
        orderDate: body.orderDate,
        expectedDate: body.expectedDate,
        status: body.status,
        note: body.note,
        warehouseId: body.warehouseId,
      })
      await tx.insert(purchaseOrderLines).values(
        lines.map((line, index) => ({
          purchaseOrderId: nextId,
          productId: line.productId,
          product: line.product,
          quantity: String(line.quantity),
          unitPrice: String(line.unitPrice),
          taxRate: String(line.taxRate),
          receivedQty: String(line.receivedQty),
          lineOrder: index,
        })),
      )
      if (hasReceipt) await createStockInForPurchaseOrder({id:nextId, tenantId, warehouseId:body.warehouseId}, lines, userId, tx)
    }),
  )
  if (hasReceipt) await notifyReceipt(id, tenantId, userId)
  return created(c, { id })
})

purchaseOrdersRoutes.put('/:id/status', requireRole('admin', 'manager'), validate(z.object({ status: purchaseStatus })), async (c) => {
  const id = c.req.param('id')
  const { status } = c.get('validatedBody') as { status: string }
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  const where = and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId))
  return db.transaction(async tx => {
    const [order] = await tx.select().from(purchaseOrders).where(where).for('update')
    if (!order) return fail(c, 404, 'Purchase order not found')
    if (order.status === status) return ok(c, { id, status })
    if (order.status === 'cancelled') return fail(c, 409, 'İptal edilen sipariş değiştirilemez.')
    const receiptStates = ['partial', 'received']
    if (receiptStates.includes(status) || receiptStates.includes(order.status)) {
      return fail(c, 409, 'Teslim durumu yalnızca mal kabul işlemiyle değişebilir.')
    }
    await tx.update(purchaseOrders).set({ status, updatedAt: new Date() }).where(where)
    return ok(c, { id, status })
  })
})

purchaseOrdersRoutes.post('/:id/receive', requireRole('admin', 'manager'), validate(receiptSchema), async (c) => {
  const id = c.req.param('id')
  const { lines } = c.get('validatedBody') as z.infer<typeof receiptSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  const userId = c.get('user')?.id
  const where = and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId))
  const result = await db.transaction(async tx => {
    // Receipts are cumulative. Serialize reads as well as writes for the same order.
    const [order] = await tx.select().from(purchaseOrders).where(where).for('update')
    if (!order) return { error: 'Purchase order not found', code: 404 as const }
    if (order.status === 'cancelled') {
      return { error: 'İptal edilen sipariş teslim alınamaz.', code: 409 as const }
    }
    const requested = new Map(lines.map(line => [line.lineId, line.receivedQty]))
    if (!lines.length || requested.size !== lines.length) {
      return { error: 'Invalid received quantities', code: 422 as const }
    }
    const existing = await tx.select().from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.purchaseOrderId, id))
    const byId = new Map(existing.map(line => [line.id, line]))
    const changes = []
    const received = []
    for (const line of lines) {
      const previous = byId.get(line.lineId)
      if (!previous) return { error: 'Purchase order line not found', code: 404 as const }
      const current = Number(previous.receivedQty ?? 0)
      if (line.receivedQty > Number(previous.quantity)) {
        return { error: 'Invalid received quantities', code: 422 as const }
      }
      if (line.receivedQty < current) {
        return { error: 'Teslim miktarı azaltılamaz. Siparişi yenileyin.', code: 409 as const }
      }
      if (line.receivedQty > current) {
        changes.push(line)
        received.push({
          productId: previous.productId,
          unitPrice: previous.unitPrice,
          receivedQty: (Math.round(line.receivedQty * 1000) - Math.round(current * 1000)) / 1000,
        })
      }
    }
    if (!changes.length) {
      if (order.status === 'partial' || order.status === 'received') {
        return { status: order.status, changed: false }
      }
      return { error: 'Invalid received quantities', code: 422 as const }
    }
    const fullyReceived = existing.every(line =>
      (requested.get(line.id) ?? Number(line.receivedQty ?? 0)) === Number(line.quantity),
    )
    const status = fullyReceived ? 'received' : 'partial'
    for (const line of changes) {
      await tx.update(purchaseOrderLines)
        .set({ receivedQty: String(line.receivedQty) })
        .where(and(eq(purchaseOrderLines.purchaseOrderId, id), eq(purchaseOrderLines.id, line.lineId)))
    }
    await tx.update(purchaseOrders).set({ status, updatedAt: new Date() }).where(where)
    await createStockInForPurchaseOrder({id, tenantId, warehouseId:order.warehouseId}, received, userId, tx)
    return { status, changed: true }
  })
  if (result.code) return fail(c, result.code, result.error)
  if (result.changed) await notifyReceipt(id, tenantId, userId)
  return ok(c, { id, status: result.status })
})
