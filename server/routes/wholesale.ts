import { Hono } from 'hono'
import {vehicleFits,vehicleRef} from '../../lib/customer-vehicles'
import {customerVehicles} from '../db/schema'
import {availableToReturn,openClaims} from '../../lib/trade'
import {allowsAction,isStaff,staffRoles} from '../../lib/roles'
import {workRoutes} from './work'
import { HTTPException } from 'hono/http-exception'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { currentAccounts, financeAccounts, invoices, products, stockMovements, transactions, wholesalePrices } from '../db/schema'
import { createDraft, saveDocument, salesLines } from '../lib/sales'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { fail, ok } from '../lib/http'
import { invalidate, tenantCachePattern } from '../lib/cache'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { istanbulDate } from '../../lib/data/follow-up'
import { quote, returnPreview, standard, totals, type Movement, type WholesaleState } from '../../lib/trade'

const id = z.string().trim().min(1).max(20)
const qty = z.number().int().positive().max(999999999)
const cents = z.number().int().positive().max(999999999999999)
const rate = z.number().int().min(0).max(9999)
const terms = z.object({
  pack:qty.max(10000),box:qty.max(10000),special:cents.nullable(),
  dealer:rate,minimum:z.number().int().min(0).max(999999999),volume:rate,
}).refine(t => !t.volume || t.minimum>0)
const request = {requestId:z.uuid()}
const change = {...request,invoice:z.string().min(1).max(30),revision:z.number().int().nonnegative()}
const note = z.string().trim().min(1).max(300)
const action = z.discriminatedUnion('kind',[
  z.object({kind:z.literal('price'),customerId:id,productId:id,terms}),
  z.object({...request,kind:z.literal('sale'),customerId:id,issueDate:z.iso.date(),dueDate:z.iso.date(),
    customerVehicle:vehicleRef.optional(),
    note:z.string().trim().max(500),items:z.array(z.object({
      id,unit:z.enum(['base','pack','box']),count:qty,quantity:qty,price:cents,tax:z.number().int().min(0).max(10000),
      partRevision:z.uuid().nullable().optional(),vehicleIndex:z.number().int().min(0).max(79).optional(),
    })).min(1).max(500)}),
  z.object({...change,kind:z.literal('payment'),amount:cents,account:id}),
  z.object({...change,kind:z.literal('claim'),productId:id,quantity:qty,serial:z.string().trim().max(90).optional(),note}),
  z.object({...change,kind:z.literal('supplier'),claimId:z.uuid(),note}),
  z.object({...change,kind:z.literal('release'),claimId:z.uuid(),resolution:z.enum(['repaired','rejected']),note}),
  z.object({...change,kind:z.literal('return'),productId:id,quantity:qty,account:id.optional(),claimId:z.uuid().optional(),note}),
  z.object({...change,kind:z.literal('ship'),note}),
  z.object({...change,kind:z.literal('deliver'),note}),
])
function conflict(message:string):never { throw new HTTPException(409,{message}) }

export const wholesaleRoutes = new Hono()
wholesaleRoutes.route('/',workRoutes)
wholesaleRoutes.get('/',requireRole('admin','manager'),async c=>{
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c,403,'Tenant scope required')
  const [rules,accounts,costs] = await Promise.all([
    db.select({productId:wholesalePrices.productId,customerId:wholesalePrices.customerId,terms:wholesalePrices.terms})
      .from(wholesalePrices).where(eq(wholesalePrices.tenantId,tenant)),
    db.select({id:financeAccounts.id,name:financeAccounts.name}).from(financeAccounts).where(and(
      eq(financeAccounts.tenantId,tenant),eq(financeAccounts.active,true),eq(financeAccounts.currency,'TRY'))),
    db.execute(sql`select m.related_doc_id as invoice,m.product_id as product,m.unit_cost::text as cost
      from stock_movements m join invoices i on i.id=m.related_doc_id and i.tenant_id=m.tenant_id
      where m.tenant_id=${tenant} and m.related_doc_type='invoice' and m.type='out' and i.wholesale is not null`),
  ])
  return ok(c,{rules,accounts,costs})
})

wholesaleRoutes.post('/',requireRole('admin','manager',...staffRoles),validate(action),async c=>{
  const tenant = c.get('tenantId')
  const author = c.get('user')?.id
  if (!tenant || !author) return fail(c,403,'Tenant scope required')
  const body = c.get('validatedBody') as z.infer<typeof action>
  const role=c.get('user')?.role??''
  if(!allowsAction(role,body.kind)) return fail(c,403,'Bu işlem için yetkiniz yok.')
  if(isStaff(role)&&body.kind==='sale'&&body.customerVehicle) return fail(c,403,'Araç kaydı için yönetici gerekli.')
  if(role==='counter'&&body.kind==='sale'&&body.dueDate!==body.issueDate)
    return fail(c,403,'Vade tanımlamak için yönetici gerekli.')
  const result = await saveDocument(async tx=>{
    await tx.execute(sql`select id from tenants where id=${tenant} for update`)
    const date = istanbulDate()
    if (body.kind !== 'price') {
      const [closed] = await tx.execute(sql`select 1 from journal_closings where tenant_id=${tenant} and through>=${date}::date limit 1`)
      if (closed) conflict('Bu dönem kapalı.')
    }
    if (body.kind === 'sale' || body.kind === 'price') {
      const fingerprint = JSON.stringify(body)
      if (body.kind === 'sale') {
        const [found] = await tx.select({id:invoices.id,state:invoices.wholesale}).from(invoices).where(and(
          eq(invoices.tenantId,tenant),sql`${invoices.wholesale}->>'requestId' = ${body.requestId}`))
        if (found) {
          if (found.state?.fingerprint !== fingerprint) conflict('İşlem numarası kullanımda.')
          return {id:found.id,repeated:true}
        }
      }
      const [customer] = await tx.select().from(currentAccounts).where(and(eq(currentAccounts.id,body.customerId),
        eq(currentAccounts.tenantId,tenant),eq(currentAccounts.active,true),eq(currentAccounts.type,'customer'))).for('share')
      if (!customer) conflict('Aktif müşteri seçin.')
      const ids = body.kind === 'price' ? [body.productId] : body.items.map(item=>item.id)
      const catalog = await tx.select().from(products).where(and(eq(products.tenantId,tenant),
        eq(products.status,'active'),inArray(products.id,ids))).orderBy(products.id).for('update')
      if (catalog.length !== ids.length) conflict('Tekrarlanan veya geçersiz ürün.')
      if (body.kind === 'price') {
        await tx.insert(wholesalePrices).values({tenantId:tenant,customerId:customer.id,productId:body.productId,terms:body.terms})
          .onConflictDoUpdate({target:[wholesalePrices.tenantId,wholesalePrices.productId,wholesalePrices.customerId],
            set:{terms:body.terms}})
        return {id:customer.id}
      }
      if (body.issueDate !== date || body.dueDate < date) conflict('Satış tarihini ve vadeyi yenileyin.')
      const prices = await tx.select().from(wholesalePrices).where(and(eq(wholesalePrices.tenantId,tenant),
        eq(wholesalePrices.customerId,customer.id),inArray(wholesalePrices.productId,ids)))
      const ref=body.customerVehicle
      const registered=ref?(await tx.select().from(customerVehicles).where(and(
        eq(customerVehicles.id,ref.id),eq(customerVehicles.revision,ref.revision),
        eq(customerVehicles.tenantId,tenant),eq(customerVehicles.customerId,customer.id)
      )).for('share'))[0]:null
      if(ref&&!registered) conflict('Araç kaydı değişti veya müşteriye ait değil. Aracı yeniden seçin.')
      const items=body.items.map(({partRevision,vehicleIndex,...item})=>{
        const p=catalog.find(row=>row.id===item.id)!
        const part=p.part
        const vehicle=vehicleIndex===undefined?undefined:part?.vehicles[vehicleIndex]
        if(registered&&vehicle&&!vehicleFits(vehicle,registered)) conflict('Seçilen parça uyum kaydı müşteri aracıyla eşleşmiyor.')
        if ((part?.revision??null)!==(partRevision??null)||vehicleIndex!==undefined&&!vehicle)
          conflict('Parça kartı değişti. Aracı ve parça kodunu yeniden kontrol edin.')
        if (!part) return item
        const {makerCode,oem,shelf,warranty}=part
        return {...item,part:{sku:p.sku,brand:p.brand??'',makerCode,oem,shelf,warranty,vehicle}}
      })
      const lines = salesLines.safeParse(items.map(item=>{
        const p = catalog.find(row=>row.id===item.id)!
        const rule = prices.find(row=>row.productId===item.id)?.terms ?? standard
        const current = quote(item.id, Math.round(Number(p.salePrice)*100),Math.round(Number(p.taxRate)*100),rule,item.count,item.unit)
        if (current.price!==item.price || current.quantity!==item.quantity || current.tax!==item.tax)
          conflict('Fiyat veya ambalaj değişti. Sepeti yenileyin.')
        return {productId:p.id,product:p.name,quantity:item.quantity,unitPrice:item.price/100,taxRate:item.tax/100}
      }))
      const sum = totals(body.items)
      if (!lines.success || sum.gross>=1e15) conflict('Satış tutarı geçersiz.')
      const draft = await createDraft(tx,tenant,{currentAccountId:customer.id,customer:customer.name,
        issueDate:date,dueDate:body.dueDate,note:body.note,createdBy:author},lines.data)
      if (!draft.ok) conflict('Satış deposunda yeterli stok yok.')
      const wholesale:WholesaleState = {...sum,requestId:body.requestId,fingerprint,items,customerVehicle:ref,
        stage:'ready',returned:{},movements:[],received:0}
      await tx.update(invoices).set({wholesale,status:'sent'}).where(and(eq(invoices.tenantId,tenant),eq(invoices.id,draft.invoiceId)))
      return {id:draft.invoiceId}
    }

    const [sale] = await tx.select().from(invoices).where(and(eq(invoices.tenantId,tenant),
      eq(invoices.id,body.invoice))).for('update')
    const state = sale?.wholesale
    if (!state || !sale.currentAccountId || sale.status==='cancelled') conflict('Toptan satış bulunamadı.')
    const previous = state.movements.find(m=>m.requestId===body.requestId)
    if (previous) {
      if (previous.fingerprint!==JSON.stringify(body)) conflict('İşlem numarası kullanımda.')
      return {id:sale.id,repeated:true,state}
    }
    if (state.movements.length!==body.revision) conflict('Kayıt değişti. Güncel tutarı kontrol edin.')
    if (!state.gross) conflict('Satış tamamen iade edilmiş.')
    const movement:Movement = {kind:body.kind,author,date,time:new Date().toISOString(),requestId:body.requestId,
      fingerprint:JSON.stringify(body),note:'note' in body ? body.note : '',cash:0,credit:0,net:0}
    if (body.kind==='claim'){
      if(state.stage!=='delivered') conflict('Önce teslim kaydını tamamlayın.')
      if(body.quantity>availableToReturn(state,body.productId)) conflict('İade veya inceleme dışındaki miktar yetersiz.')
      if(body.serial&&body.quantity!==1) conflict('Seri numaralı parçaları ayrı kaydedin.')
      if(body.serial&&openClaims(state).some(c=>c.serial===body.serial&&c.productId===body.productId))
        conflict('Bu seri numarası zaten incelemede.')
      movement.productId=body.productId
      movement.quantity=body.quantity
      movement.serial=body.serial
    }else if(body.kind==='supplier'||body.kind==='release'){
      const claim=openClaims(state).find(c=>c.id===body.claimId)
      if(!claim) conflict('Açık inceleme kaydı bulunamadı.')
      if(body.kind==='supplier'&&claim.supplier) conflict('Tedarikçiye gönderim zaten kaydedildi.')
      movement.claimId=claim.id
      if(body.kind==='release') movement.resolution=body.resolution
    }else if (body.kind==='ship') {
      if (state.stage!=='ready') conflict('Sevk zaten işlendi.')
      state.stage='shipped'
    } else if (body.kind==='deliver') {
      if (state.stage!=='shipped') conflict('Önce sevk kaydı oluşturun.')
      state.stage='delivered'
    } else if (body.kind==='payment') {
      if (body.amount>state.gross-state.received) conflict('Tutar kalan borcu aşıyor.')
      movement.cash=body.amount
    } else {
      const preview = returnPreview(state,body.productId,body.quantity,body.claimId)
      if (!preview) conflict('İade miktarı satış miktarını aşıyor.')
      const [out] = await tx.select().from(stockMovements).where(and(eq(stockMovements.tenantId,tenant),
        eq(stockMovements.relatedDocType,'invoice'),eq(stockMovements.relatedDocId,sale.id),
        eq(stockMovements.productId,body.productId),eq(stockMovements.type,'out')))
      if (!out) conflict('Orijinal stok çıkışı bulunamadı.')
      await tx.select({id:products.id}).from(products).where(and(eq(products.tenantId,tenant),eq(products.id,out.productId))).for('update')
      if(body.claimId){
        movement.claimId=body.claimId
        state.damaged={...state.damaged,[body.productId]:(state.damaged?.[body.productId]??0)+body.quantity}
      }else await tx.insert(stockMovements).values({tenantId:tenant,warehouseId:out.warehouseId,productId:out.productId,
        type:'in',qty:String(body.quantity),unitCost:out.unitCost,relatedDocType:'wholesale_return',
        relatedDocId:sale.id,note:body.note,createdBy:author})
      movement.productId=body.productId
      movement.quantity=body.quantity
      movement.cash=-preview.refund
      movement.credit=preview.credit
      movement.net=preview.netCredit
      state.returned=preview.returned
      state.gross=preview.gross
      state.net=preview.net
    }
    if (movement.cash) {
      if (!('account' in body) || !body.account) conflict('Para iadesi için ödeme hesabı seçin.')
      const [account] = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.id,body.account),
        eq(financeAccounts.tenantId,tenant),eq(financeAccounts.currency,'TRY'),eq(financeAccounts.active,true))).for('share')
      if (!account||role==='cashier'&&account.type!=='cash') conflict('Yetkili olduğunuz aktif TL hesabını seçin.')
      movement.account=account.id
      const category = movement.cash>0 ? 'Tahsilat' : 'Satış iadesi'
      await tx.insert(transactions).values({id:'W'+crypto.randomUUID().replaceAll('-','').slice(0,19),
        tenantId:tenant,date,description:sale.customer+' · '+sale.id+' · '+category,category,
        financeAccountId:account.id,type:movement.cash>0?'income':'expense',amount:(Math.abs(movement.cash)/100).toFixed(2),
        relatedDocType:'invoice',relatedDocId:sale.id,currentAccountId:sale.currentAccountId,createdBy:author})
      state.received+=movement.cash
    }
    state.movements.push(movement)
    await tx.update(invoices).set({wholesale:state,status:state.gross===state.received?'paid':'sent',updatedAt:new Date()})
      .where(and(eq(invoices.id,sale.id),eq(invoices.tenantId,tenant)))
    return {id:sale.id,state}
  })
  await Promise.all(['reports:sales','reports:cashflow','products:list','stock:summary','finance:summary']
    .map(key=>invalidate(tenantCachePattern(key,tenant))))
  if (!result.repeated) await audit({userId:author,action:'create',entity:'wholesale',entityId:result.id,
    newValues:body,ip:clientAddress(c)})
  return ok(c,isStaff(role)?{id:result.id}:result)
})
