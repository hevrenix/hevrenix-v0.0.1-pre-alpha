import { Hono } from 'hono'
import {and,eq,ilike,inArray,ne,or,sql} from 'drizzle-orm'
import {z} from 'zod'
import {db} from '../db/client'
import {currentAccounts,financeAccounts,invoices,invoiceLines,wholesalePrices} from '../db/schema'
import {fail,ok} from '../lib/http'
import {requireRole} from '../middleware/auth'
import {validate} from '../middleware/validate'
import {searchCounter} from '../lib/parts-counter'
import {clearFilter} from '../../lib/auto-parts'
import {standard} from '../../lib/trade'
import {staffRoles} from '../../lib/roles'

export const workRoutes=new Hono()
workRoutes.get('/work',requireRole(...staffRoles),async c=>{
  const tenant=c.get('tenantId')
  const role=c.get('user')?.role
  if(!tenant) return fail(c,403,'İşletme gerekli.')
  if(role==='counter'){
    const customers=await db.select({id:currentAccounts.id,name:currentAccounts.name})
      .from(currentAccounts).where(and(eq(currentAccounts.tenantId,tenant),
        eq(currentAccounts.active,true),eq(currentAccounts.type,'customer'))).orderBy(currentAccounts.name)
    return ok(c,{customers})
  }
  const cash=role==='cashier'
  const term=(c.req.query('q')??'').trim().slice(0,100)
  const pattern='%'+term+'%'
  const rows=await db.select({id:invoices.id,customer:invoices.customer,date:invoices.issueDate,state:invoices.wholesale})
    .from(invoices).where(and(eq(invoices.tenantId,tenant),ne(invoices.status,'cancelled'),
      term?or(ilike(invoices.id,pattern),ilike(invoices.customer,pattern)):undefined,
      cash?sql`(${invoices.wholesale}->>'gross')::bigint > (${invoices.wholesale}->>'received')::bigint`
        :sql`${invoices.wholesale}->>'stage' in ('ready','shipped') and (${invoices.wholesale}->>'gross')::bigint>0`
    )).orderBy(invoices.issueDate,invoices.id).limit(51)
  const batch=rows.slice(0,50)
  const accounts=cash?await db.select({id:financeAccounts.id,name:financeAccounts.name}).from(financeAccounts)
    .where(and(eq(financeAccounts.tenantId,tenant),eq(financeAccounts.type,'cash'),
      eq(financeAccounts.active,true),eq(financeAccounts.currency,'TRY'))):[]
  const lines=cash||!batch.length?[]:await db.select({invoice:invoiceLines.invoiceId,id:invoiceLines.productId,name:invoiceLines.product})
    .from(invoiceLines).where(inArray(invoiceLines.invoiceId,batch.map(r=>r.id)))
  // Explicit projection keeps financial details and movement fingerprints out of shipment responses.
  const jobs=batch.map(({state,...row})=>{
    const s=state!
    const job={...row,revision:s.movements.length}
    if(cash) return {...job,balance:s.gross-s.received}
    return {...job,stage:s.stage,lines:s.items.map(item=>({
      name:lines.find(l=>l.invoice===row.id&&l.id===item.id)?.name??item.id,
      sku:item.part?.sku,shelf:item.part?.shelf,quantity:item.quantity-(s.returned[item.id]??0)
    })).filter(l=>l.quantity>0)}
  })
  return ok(c,{accounts,jobs,more:rows.length>50})
})

const lookup=z.object({search:z.string().trim().max(160),customerId:z.string().min(1).max(20),
  page:z.number().int().min(0).max(100000)})
workRoutes.post('/lookup',requireRole('counter'),validate(lookup),async c=>{
  const tenant=c.get('tenantId')
  if(!tenant) return fail(c,403,'İşletme gerekli.')
  const {customerId,page,search}=c.get('validatedBody') as z.infer<typeof lookup>
  const {matches,total}=await searchCounter(tenant,{search,page,ids:[],filter:clearFilter})
  const rules=matches.length?await db.select({id:wholesalePrices.productId,terms:wholesalePrices.terms})
    .from(wholesalePrices).where(and(eq(wholesalePrices.tenantId,tenant),eq(wholesalePrices.customerId,customerId),
      inArray(wholesalePrices.productId,matches.map(m=>m.p.id)))):[]
  return ok(c,{total,items:matches.map(({p,matched})=>({
    id:p.id,sku:p.sku,name:p.name,unit:p.unit,stock:p.stock,shelf:p.part?.shelf,
    terms:rules.find(r=>r.id===p.id)?.terms??standard,list:Math.round(p.salePrice*100),tax:Math.round(p.taxRate*100),
    partRevision:p.part?.revision??null,vehicles:matched.map(v=>({...v,index:p.part!.vehicles.indexOf(v)}))
  }))})
})
