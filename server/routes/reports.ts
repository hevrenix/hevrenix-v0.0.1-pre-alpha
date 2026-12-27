import { Hono } from 'hono'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db/client'
import {
  deals,
  financeAccounts,
  invoiceLines,
  invoices,
  leads,
  products,
  stockMovements,
  transactions,
} from '../db/schema'
import { cached, tenantCacheKey } from '../lib/cache'
import { fail, ok } from '../lib/http'
import { toNumber } from '../lib/serializers'
import { requireRole } from '../middleware/auth'
import { z } from 'zod'
import type { Source } from '../../lib/accounting'
import { istanbulDate } from '../../lib/data/follow-up'

function reportMonths(period = 'month') {
  switch (period) {
    case 'month': return 1
    case 'quarter': return 3
    case 'year': return 12
    case 'all': return 0
    default: return null
  }
}

export const reportsRoutes = new Hono()

reportsRoutes.get('/idle-stock',requireRole('admin','manager'),async c => {
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c,403,'İşletme gerekli.')
  const input = z.object({
    days:z.enum(['30','60','90']).default('30'),
    page:z.coerce.number().int().min(1).max(1000000).default(1),
    search:z.string().trim().max(100).default(''),
  }).safeParse(c.req.query())
  if (!input.success) return fail(c,400,'Geçersiz rapor filtresi.')
  const {days,page,search} = input.data
  const today = istanbulDate()
  const rows = await db.execute(sql`
    with balance as (
      select product_id, sum(case when type='out' then -qty else qty end) qty,
        min(created_at)::date first_stock
      from stock_movements where tenant_id=${tenant}
      group by product_id
    ), sales as (
      select l.product_id, max(i.issue_date) last_sale
      from invoices i join invoice_lines l on i.id=l.invoice_id
      where i.tenant_id=${tenant} and i.status in ('sent','paid','overdue')
        and i.issue_date<=${today}::date
        and l.quantity>coalesce((i.wholesale->'returned'->>l.product_id)::numeric,0)
      group by l.product_id
    ), idle as (
      select p.id,p.sku,p.name,p.unit,p.part->>'shelf' shelf,b.qty,s.last_sale::text,
        ${today}::date-coalesce(s.last_sale,b.first_stock) age,
        case when p.cost_price>0 then round(p.cost_price*b.qty*100)::text end value
      from products p join balance b on p.id=b.product_id left join sales s on p.id=s.product_id
      where p.tenant_id=${tenant} and p.status='active' and b.qty>0
        and ${today}::date-coalesce(s.last_sale,b.first_stock)>=${Number(days)}::int
        and strpos(lower(concat_ws(' ',p.name,p.sku,p.brand,p.barcode,p.part->>'shelf',p.part->>'oem')),lower(${search}::text))>0
    )
    select count(*)::int total, count(*) filter(where last_sale is null)::int never,
      count(*) filter(where value is null)::int missing, coalesce(sum(value::numeric),0)::text amount,
      (select coalesce(json_agg(r),'[]') from (
        select * from idle order by value::numeric desc nulls last,age desc,id limit 50 offset ${(page-1)*50}
      ) r) items from idle
  `)
  return ok(c,rows[0])
})

reportsRoutes.get('/margins',requireRole('admin','manager'),async c => {
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c,403,'Tenant scope required')
  const range = z.object({from:z.iso.date(),to:z.iso.date()}).safeParse(c.req.query())
  if (!range.success || range.data.from > range.data.to) return fail(c,400,'Geçersiz tarih aralığı.')
  // Pair sold quantity with the cost captured at dispatch, never today's catalogue cost.
  const rows = await db.execute(sql`
    with sold as (
      select i.id, l.product_id, min(l.product) as name,
        sum(l.quantity-coalesce((i.wholesale->'returned'->>l.product_id)::numeric,0)) as qty,
        sum(coalesce((i.wholesale->'damaged'->>l.product_id)::numeric,0)) as damaged,
        sum((l.quantity-coalesce((i.wholesale->'returned'->>l.product_id)::numeric,0))*l.unit_price) as revenue
      from invoices i join invoice_lines l on i.id=l.invoice_id
      where i.tenant_id=${tenant} and i.status in ('sent','paid','overdue')
        and i.issue_date between ${range.data.from}::date and ${range.data.to}::date
      group by i.id,l.product_id,case when l.product_id is null then l.product end
    ), costs as (
      select related_doc_id,product_id,sum(case when type='out' then qty else -qty end) as qty,
        case when bool_and(unit_cost is not null) then sum((case when type='out' then qty else -qty end)*unit_cost) end as cost
      from stock_movements where tenant_id=${tenant} and
        ((related_doc_type='invoice' and type='out') or (related_doc_type='wholesale_return' and type='in'))
      group by related_doc_id,product_id
    )
    select s.product_id as id,min(s.name) as name,sum(s.qty)::text as quantity,
      round(sum(s.revenue)*100)::text as revenue,
      case when bool_and(c.cost is not null and c.qty=s.qty+s.damaged)
        then round(sum(c.cost)*100)::text end as cost
    from sold s left join costs c on c.related_doc_id=s.id and c.product_id=s.product_id
    group by s.product_id,case when s.product_id is null then s.name end
    order by sum(s.revenue) desc
  `)
  return ok(c,rows)
})

reportsRoutes.get('/sales-ledger', requireRole('admin', 'manager'), async c => {
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c, 403, 'Tenant scope required')
  // Aggregate lines and payments independently to avoid multiplying invoice amounts.
  const rows = await db.execute<Source>(sql`
    with sales as (
      select i.id, i.customer, i.issue_date::text as issued, i.status,
        i.wholesale->'movements' as movements,
        coalesce(round(sum(l.quantity*l.unit_price)*100),0)::text as net,
        coalesce(round(sum(l.quantity*l.unit_price*(1+l.tax_rate/100))*100),0)::text as gross
      from invoices i left join invoice_lines l on l.invoice_id=i.id
      where i.tenant_id=${tenant} and i.status in ('sent','paid','overdue')
      group by i.id
    ), receipts as (
      select t.related_doc_id, json_agg(json_build_object(
        'id', t.id, 'date', t.date, 'amount', round(t.amount*100)::text,
        'currency', a.currency, 'kind', a.type, 'direction', t.type
      )) as payments
      from transactions t join finance_accounts a on a.id=t.finance_account_id and a.tenant_id=t.tenant_id
      where t.tenant_id=${tenant} and t.related_doc_type='invoice'
      group by t.related_doc_id
    )
    select sales.*, coalesce(receipts.payments, '[]'::json) as payments
    from sales left join receipts on receipts.related_doc_id=sales.id
    order by issued desc, sales.id
  `)
  return ok(c, rows)
})

reportsRoutes.get('/sales-summary', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const period = c.req.query('period') ?? 'month'
  const months = reportMonths(period)
  if (months === null) return fail(c, 400, 'Invalid reporting period')
  const data = await cached(
    tenantCacheKey('reports:sales', tenantId, period),
    300,
    async () => {
      const start = sql`(select max(issue_date) from ${invoices} where tenant_id = ${tenantId}) - make_interval(months => ${months}::int)`
      const totals = db.select({
        id: invoices.id,
        amount: sql<string>`coalesce((${invoices.wholesale}->>'gross')::numeric/100, round(sum(${invoiceLines.quantity} * ${invoiceLines.unitPrice} * (1 + ${invoiceLines.taxRate} / 100)), 2))`.as('amount'),
      }).from(invoices).innerJoin(invoiceLines, eq(invoiceLines.invoiceId, invoices.id))
        .where(and(eq(invoices.tenantId, tenantId), inArray(invoices.status, ['sent', 'paid', 'overdue']),
          months ? sql`${invoices.issueDate} >= ${start}` : undefined))
        .groupBy(invoices.id).as('totals')
      const [summary] = await db.select({
        totalRevenue: sql<number>`coalesce(sum(${totals.amount}), 0)`.mapWith(Number),
        invoiceCount: sql<number>`count(*)`.mapWith(Number),
        avgOrderValue: sql<number>`coalesce(round(avg(${totals.amount}), 2), 0)`.mapWith(Number),
      }).from(totals)
      return summary
    },
  )
  return ok(c, data)
})

reportsRoutes.get('/stock-value', async (c) => {
  const tenantId = c.get('tenantId')
  const [productItems, movementItems] = await Promise.all([
    db.select().from(products).where(tenantId ? eq(products.tenantId, tenantId) : undefined),
    db
      .select()
      .from(stockMovements)
      .where(tenantId ? eq(stockMovements.tenantId, tenantId) : undefined),
  ])
  const totalStockValue = productItems.reduce((sum, product) => {
    const stock = movementItems
      .filter((movement) => movement.productId === product.id)
      .reduce(
        (stockSum, movement) =>
          stockSum +
          (movement.type === 'out' ? -toNumber(movement.qty) : toNumber(movement.qty)),
        0,
      )
    return sum + stock * toNumber(product.costPrice)
  }, 0)
  return ok(c, { totalStockValue })
})

reportsRoutes.get('/cash-flow', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const period = c.req.query('period') ?? 'month'
  const months = reportMonths(period)
  if (months === null) return fail(c, 400, 'Invalid reporting period')
  const data = await cached(
    tenantCacheKey('reports:cashflow', tenantId, period),
    300,
    async () => {
      const start = sql`(select max(date) from ${transactions} where tenant_id = ${tenantId}) - make_interval(months => ${months}::int)`
      const rows = await db.select({
        date: transactions.date,
        income: sql<number>`coalesce(sum(${transactions.amount}) filter (where ${transactions.type} = 'income'), 0) * 100`.mapWith(Number),
        expense: sql<number>`coalesce(sum(${transactions.amount}) filter (where ${transactions.type} = 'expense'), 0) * 100`.mapWith(Number),
      }).from(transactions).innerJoin(financeAccounts, eq(financeAccounts.id, transactions.financeAccountId))
        .where(and(eq(transactions.tenantId, tenantId), eq(financeAccounts.tenantId, tenantId),
          eq(financeAccounts.currency, 'TRY'), months ? sql`${transactions.date} >= ${start}` : undefined))
        .groupBy(transactions.date).orderBy(transactions.date)
      return {
        dailySeries: rows.map(({ date, income, expense }) => ({
          date, income: income / 100, expense: expense / 100, net: (income - expense) / 100,
        })),
        totalIncome: rows.reduce((sum, row) => sum + row.income, 0) / 100,
        totalExpense: rows.reduce((sum, row) => sum + row.expense, 0) / 100,
      }
    },
  )
  return ok(c, data)
})

reportsRoutes.get('/crm-funnel', async (c) => {
  const tenantId = c.get('tenantId')
  const [leadItems, dealItems] = await Promise.all([
    db.select().from(leads).where(tenantId ? eq(leads.tenantId, tenantId) : undefined),
    db.select().from(deals).where(tenantId ? eq(deals.tenantId, tenantId) : undefined),
  ])
  const qualifiedCount = leadItems.filter((item) => item.status === 'qualified').length
  const wonDeals = dealItems.filter((item) => item.stage === 'won')
  return ok(c, {
    leadCount: leadItems.length,
    qualifiedCount,
    dealCount: dealItems.length,
    wonCount: wonDeals.length,
    totalWonValue: wonDeals.reduce((sum, item) => sum + toNumber(item.value), 0),
    conversionRate: leadItems.length ? wonDeals.length / leadItems.length : 0,
  })
})
