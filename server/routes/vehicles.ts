import {randomUUID} from 'node:crypto'
import {Hono} from 'hono'
import {and,desc,eq,like,or} from 'drizzle-orm'
import {z} from 'zod'
import {vehicleKey,vehicleRef,vehicleSchema} from '../../lib/customer-vehicles'
import {db} from '../db/client'
import {customerVehicles as v,currentAccounts as clients} from '../db/schema'
import {requireRole} from '../middleware/auth'
import {validate} from '../middleware/validate'
import {isUniqueViolation} from '../lib/ids'
import {audit} from '../lib/audit'
import {fail,ok} from '../lib/http'

export const vehicleRoutes=new Hono()
vehicleRoutes.use('*',requireRole('admin','manager'))
const search=z.object({customerId:z.string().max(20),term:z.string().max(40).transform(vehicleKey).pipe(z.string().regex(/^[A-Z0-9]*$/))})
function present(row:typeof v.$inferSelect){
  const {id,revision,customerId,make,model,year,engine,plate,vin}=row
  return {id,revision,customerId,make,model,year,engine,plate:plate??'',vin:vin??''}
}
vehicleRoutes.post('/search',validate(search),async c=>{
  const tenant=c.get('tenantId')
  if(!tenant) return fail(c,403,'İşletme gerekli.')
  const {customerId,term}=c.get('validatedBody') as z.infer<typeof search>
  if(!customerId&&!term) return ok(c,{rows:[],more:false})
  const rows=await db.select().from(v).where(and(eq(v.tenantId,tenant),
    customerId?eq(v.customerId,customerId):undefined,
    term?or(like(v.plate,'%'+term+'%'),like(v.vin,'%'+term+'%')):undefined))
    .orderBy(desc(v.updatedAt),v.id).limit(51)
  return ok(c,{rows:rows.slice(0,50).map(present),more:rows.length>50})
})

const save=z.object({vehicle:vehicleSchema,previous:vehicleRef.optional()})
vehicleRoutes.post('/save',validate(save),async c=>{
  const tenantId=c.get('tenantId')
  if(!tenantId) return fail(c,403,'İşletme gerekli.')
  const {vehicle,previous}=c.get('validatedBody') as z.infer<typeof save>
  const values={...vehicle,plate:vehicle.plate||null,vin:vehicle.vin||null}
  try{
    const row=await db.transaction(async tx=>{
      const [buyer]=await tx.select({id:clients.id}).from(clients).where(and(eq(clients.tenantId,tenantId),
        eq(clients.id,vehicle.customerId),eq(clients.type,'customer'),eq(clients.active,true))).for('share')
      if(!buyer) return null
      if(!previous) return (await tx.insert(v).values({...values,tenantId}).returning())[0]
      return (await tx.update(v).set({...values,revision:randomUUID(),updatedAt:new Date()}).where(and(
        eq(v.tenantId,tenantId),eq(v.customerId,buyer.id),eq(v.id,previous.id),eq(v.revision,previous.revision)
      )).returning())[0]
    })
    if(!row) return fail(c,409,'Araç kaydı değişti veya müşteri aktif değil. Kaydı yeniden seçin.')
    await audit({userId:c.get('user')?.id,entity:'customer_vehicle',entityId:row.id,
      action:previous?'update':'create',newValues:{customerId:row.customerId,revision:row.revision}})
    return ok(c,present(row))
  }catch(error){
    if(isUniqueViolation(error)) return fail(c,409,'Bu plaka veya şasi numarası zaten kayıtlı.')
    throw error
  }
})
