import { Hono } from 'hono'
import { and, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { requireActiveAccount } from '../lib/account'
import { currentAccounts, invoices, products, quotationLines, quotations } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { invalidate, tenantCachePattern } from '../lib/cache'
import { eventBus } from '../lib/event-bus'
import { insertWithGeneratedId, nextDocumentId } from '../lib/ids'
import { createDraft, documentRows, salesLines, saveDocument } from '../lib/sales'
import { created, fail, ok, pagination } from '../lib/http'
import { escapeHtml } from '../lib/html'
import { sendMail } from '../lib/mailer'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const quotationSchema = z.object({
  currentAccountId: z.string().min(1).max(20).nullish(),
  customer: z.string().trim().min(1).max(255),
  date: z.iso.date(),
  validUntil: z.iso.date(),
  note: z.string().nullish(),
  status: z.enum(['draft', 'sent', 'accepted', 'rejected', 'expired']).optional(),
  lines: salesLines,
})

async function checkReferences(tenantId: string, body: Partial<z.infer<typeof quotationSchema>>) {
  const ids = [...new Set(body.lines?.flatMap(line => line.productId ? [line.productId] : []))]
  if (ids.length) {
    const found = await db.select({ id: products.id }).from(products)
      .where(and(eq(products.tenantId, tenantId), inArray(products.id, ids)))
    if (found.length !== ids.length) return 'Product not found'
  }
}

export const quotationsRoutes = new Hono()

quotationsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  const status = c.req.query('status')
  const search = c.req.query('search')
  const { page, limit, offset } = pagination(c)
  const filters: SQL[] = [
    tenantId ? eq(quotations.tenantId, tenantId) : undefined,
    status ? eq(quotations.status, status) : undefined,
    search ? ilike(quotations.customer, `%${search}%`) : undefined,
  ].filter((filter): filter is SQL => filter !== undefined)
  const [items, countResult] = await Promise.all([
    db
      .select()
      .from(quotations)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(quotations.date), desc(quotations.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<string>`count(*)` })
      .from(quotations)
      .where(filters.length ? and(...filters) : undefined),
  ])
  const lines = items.length
    ? await db
        .select()
        .from(quotationLines)
        .where(inArray(quotationLines.quotationId, items.map((item) => item.id)))
    : []
  const total = Number(countResult[0]?.count ?? 0)
  return ok(
    c,
    items.map((item) => ({
      ...item,
      relatedInvoice: item.convertedToInvoiceId,
      lines: lines
        .filter((line) => line.quotationId === item.id)
        .sort((a, b) => a.lineOrder - b.lineOrder)
        .map((line) => ({
          productId: line.productId,
          product: line.product,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unitPrice),
          taxRate: Number(line.taxRate),
        })),
    })),
    { total, page, limit, pages: Math.ceil(total / limit) },
  )
})

quotationsRoutes.get('/:id', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  const [quotation] = await db
    .select()
    .from(quotations)
    .where(
      and(
        eq(quotations.id, id),
        ...(tenantId ? [eq(quotations.tenantId, tenantId)] : []),
      ),
    )
  if (!quotation) return fail(c, 404, 'Quotation not found')
  const lines = await db.select().from(quotationLines).where(eq(quotationLines.quotationId, id))
  return ok(c, {
    ...quotation,
    relatedInvoice: quotation.convertedToInvoiceId,
    lines: lines
      .sort((a, b) => a.lineOrder - b.lineOrder)
      .map((line) => ({
        productId: line.productId,
        product: line.product,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        taxRate: Number(line.taxRate),
      })),
  })
})

quotationsRoutes.post('/', validate(quotationSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof quotationSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  if (body.status && body.status !== 'draft') return fail(c, 422, 'Yeni teklif taslak olarak oluşturulmalıdır.')
  if (body.date > body.validUntil) return fail(c, 422, 'Teklif geçerlilik tarihi hatalı.')
  const missing = await checkReferences(tenantId, body)
  if (missing) return fail(c, 404, missing)
  const { lines, ...header } = body
  const id = await insertWithGeneratedId(
    async () => (await db.select({ id: quotations.id }).from(quotations)
      .where(eq(quotations.tenantId, tenantId))).map(item => item.id),
    ids => nextDocumentId(ids, 'TKL', tenantId),
    nextId => db.transaction(async tx => {
      await requireActiveAccount(tx, tenantId, body.currentAccountId)
      await tx.insert(quotations).values({ ...header, id: nextId, tenantId, createdBy: c.get('user')?.id })
      await tx.insert(quotationLines).values(documentRows(lines).map(line => ({ ...line, quotationId: nextId })))
    }),
  )
  await audit({
    userId: c.get('user')?.id, action: 'create', entity: 'quotation', entityId: id,
    newValues: body, ip: clientAddress(c), userAgent: c.req.header('user-agent'),
  })
  return created(c, { id })
})

quotationsRoutes.put('/:id', validate(quotationSchema.partial()), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as Partial<z.infer<typeof quotationSchema>>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const missing = await checkReferences(tenantId, body)
  if (missing) return fail(c, 404, missing)
  const result = await db.transaction(async tx => {
    const scope = and(eq(quotations.id, id), eq(quotations.tenantId, tenantId))
    const [quotation] = await tx.select().from(quotations).where(scope).for('update')
    if (!quotation) return { code: 404 as const, error: 'Quotation not found' }
    if (quotation.convertedToInvoiceId) return { code: 409 as const, error: 'Faturalanmış teklif değiştirilemez.' }
    const editsContent = Object.keys(body).some(key => key !== 'status')
    if (editsContent && quotation.status !== 'draft') {
      return { code: 409 as const, error: 'Yalnızca taslak tekliflerin içeriği düzenlenebilir.' }
    }
    if (body.status && body.status !== quotation.status) {
      const allowed = quotation.status === 'draft' ? body.status === 'sent'
        : quotation.status === 'sent' && ['accepted', 'rejected', 'expired'].includes(body.status)
      if (!allowed) return { code: 409 as const, error: 'Geçersiz teklif durum değişikliği.' }
    } else if (!editsContent) {
      return { updated: quotation, notify: false }
    }
    await requireActiveAccount(tx, tenantId, body.currentAccountId === undefined ? quotation.currentAccountId : body.currentAccountId)
    const { lines, ...header } = body
    if ((header.date ?? quotation.date) > (header.validUntil ?? quotation.validUntil)) {
      return { code: 422 as const, error: 'Teklif geçerlilik tarihi hatalı.' }
    }
    const [updated] = await tx.update(quotations).set({ ...header, updatedAt: new Date() }).where(scope).returning()
    if (lines) {
      await tx.delete(quotationLines).where(eq(quotationLines.quotationId, id))
      await tx.insert(quotationLines).values(documentRows(lines).map(line => ({ ...line, quotationId: id })))
    }
    return { updated, notify: header.status === 'sent' && quotation.status !== 'sent' }
  })
  if (result.code) return fail(c, result.code, result.error)
  if (result.notify && result.updated.currentAccountId) {
    const [account] = await db.select().from(currentAccounts).where(and(
      eq(currentAccounts.id, result.updated.currentAccountId), eq(currentAccounts.tenantId, tenantId),
    ))
    if (account?.email) {
      const customer = result.updated.customer
      await sendMail(
        account.email,
        `Teklif Gönderildi - ${customer}`,
        `<p>Sayın ${escapeHtml(customer)}, teklifiniz HEVRENIX üzerinden gönderildi.</p><p>Belge No: ${escapeHtml(id)}</p>`,
      ).catch(() => console.error('Quotation email failed'))
    }
  }
  return ok(c, { id })
})

quotationsRoutes.delete('/:id', requireRole('admin', 'manager'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const result = await db.transaction(async tx => {
    const scope = and(eq(quotations.id, id), eq(quotations.tenantId, tenantId))
    const [quotation] = await tx.select().from(quotations).where(scope).for('update')
    if (!quotation) return { code: 404 as const, error: 'Quotation not found' }
    const [linked] = await tx.select({ id: invoices.id }).from(invoices)
      .where(and(eq(invoices.relatedQuotationId, id), eq(invoices.tenantId, tenantId))).limit(1)
    if (linked || quotation.convertedToInvoiceId) return { code: 409 as const, error: 'Faturalanmış teklif silinemez.' }
    await tx.delete(quotations).where(scope)
  })
  if (result) return fail(c, result.code, result.error)
  return ok(c, { id })
})

quotationsRoutes.post('/:id/convert-to-invoice', requireRole('admin', 'manager'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const userId = c.get('user')?.id
  const result = await saveDocument(async tx => {
    const scope = and(eq(quotations.id, id), eq(quotations.tenantId, tenantId))
    const [quotation] = await tx.select().from(quotations).where(scope).for('update')
    if (!quotation) return { code: 404 as const, error: 'Quotation not found' }
    if (quotation.convertedToInvoiceId) {
      const [linked] = await tx.select({ id: invoices.id }).from(invoices).where(and(
        eq(invoices.id, quotation.convertedToInvoiceId), eq(invoices.tenantId, tenantId), eq(invoices.relatedQuotationId, id),
      ))
      if (!linked) return { code: 409 as const, error: 'Teklife bağlı fatura doğrulanamadı.' }
      return { invoiceId: linked.id, existing: true }
    }
    if (['expired', 'rejected'].includes(quotation.status) || quotation.validUntil < quotation.date) {
      return { code: 409 as const, error: 'Teklif faturaya çevrilemez.' }
    }
    const rows = await tx.select().from(quotationLines).where(eq(quotationLines.quotationId, id))
      .orderBy(quotationLines.lineOrder)
    const lines = salesLines.safeParse(rows)
    if (!lines.success) return { code: 422 as const, error: 'Geçersiz teklif satırları.' }
    const draft = await createDraft(tx, tenantId, {
      currentAccountId: quotation.currentAccountId,
      customer: quotation.customer,
      issueDate: quotation.date,
      dueDate: quotation.validUntil,
      note: quotation.note,
      relatedQuotationId: id,
      createdBy: userId,
    }, lines.data)
    if (!draft.ok) return { code: 422 as const, error: 'Ürün bulunamadı veya stok yetersiz.' }
    await tx.update(quotations).set({
      status: 'accepted', convertedToInvoiceId: draft.invoiceId, updatedAt: new Date(),
    }).where(scope)
    return { invoiceId: draft.invoiceId, existing: false }
  })
  if (result.code) return fail(c, result.code, result.error)
  const { invoiceId } = result
  if (!result.existing) {
    await Promise.all(['reports:sales', 'products:list', 'stock:summary']
      .map(key => invalidate(tenantCachePattern(key, tenantId))))
    eventBus.emit('quotation.accepted', { quotationId: id, invoiceId, userId })
  }
  return ok(c, { invoiceId })
})
