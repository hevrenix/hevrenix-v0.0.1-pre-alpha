import {and,eq,sql} from 'drizzle-orm'
import {z} from 'zod'
import {db} from '../db/client'
import {products,stockMovements} from '../db/schema'
import {counterPageSize,findParts,key,prepareParts,type CounterResults} from '../../lib/auto-parts'

const field=z.string().max(90)
export const counterQuery=z.object({
  search:z.string().max(160),page:z.number().int().min(0).max(100000),
  ids:z.array(z.string().min(1).max(20)).max(502),
  filter:z.object({make:field,model:field,engine:field,group:field,year:z.string().regex(/^\d{0,4}$/),
    stock:z.boolean(),critical:z.boolean()}),
})

type Index=ReturnType<typeof prepareParts>
function buildIndex(index:Index){
  const byId=new Map(index.map(({p})=>[p.id,p]))
  const models=new Map<string,Pick<Index[number]['vehicles'][number],'make'|'model'|'v'>>()
  let weight=index.length
  for(const row of index){
    weight+=row.vehicles.length+row.codes.length+(row.p.part?.offers.length??0)
    for(const v of row.vehicles) models.set(JSON.stringify([v.v.make,v.v.model,v.v.engine]),v)
  }
  return {index,byId,models:[...models.values()],weight}
}

// One bounded process cache. Recheck both tables in the same snapshot before reuse.
type Snapshot=ReturnType<typeof buildIndex>
const cache=new Map<string,{stamp:string;data:Snapshot;expires:number}>()
const budget=250000
async function snapshot(tenant:string){
  return db.transaction(async tx=>{
    const scope=and(eq(products.tenantId,tenant),eq(products.status,'active'))
    const [version]=await tx.select({
      cards:sql<string>`sum(hashtextextended(${products.id} || ':' || xmin::text,0))::text`,
      stock:sql<string>`(select sum(hashtextextended(id::text || ':' || xmin::text,0))::text
         from ${stockMovements} where tenant_id=${tenant})`,
    }).from(products).where(scope)
    const stamp=JSON.stringify(version)
    const hit=cache.get(tenant)
    if(hit&&hit.expires>Date.now()&&hit.stamp===stamp) return hit.data
    const balances=tx.select({id:stockMovements.productId,
      qty:sql<string>`sum(case when ${stockMovements.type}='out' then -${stockMovements.qty} else ${stockMovements.qty} end)`.as('balance')
    }).from(stockMovements).where(eq(stockMovements.tenantId,tenant)).groupBy(stockMovements.productId).as('balances')
    const rows=await tx.select({p:products,qty:balances.qty}).from(products)
      .leftJoin(balances,eq(products.id,balances.id)).where(scope).orderBy(products.id)
    const data=buildIndex(prepareParts(rows.map(({p,qty})=>({
      id:p.id,sku:p.sku,name:p.name,brand:p.brand??'',barcode:p.barcode??'',unit:p.unit,
      part:p.part,stock:Number(qty??0),costPrice:Number(p.costPrice),supplierPrice:Number(p.costPrice),
      salePrice:Number(p.salePrice),taxRate:Number(p.taxRate),reorderPoint:p.reorderPoint,status:'active',
      createdAt:p.createdAt.toISOString().slice(0,10),description:'',category:'',
    }))))
    cache.delete(tenant)
    if(data.weight<=budget){
      let used=data.weight
      for(const [id,entry] of [...cache].reverse()){
        if(entry.expires<=Date.now()||used+entry.data.weight>budget||cache.size>=12) cache.delete(id)
        else used+=entry.data.weight
      }
      cache.set(tenant,{data,stamp,expires:Date.now()+120000})
    }
    return data
  },{isolationLevel:'repeatable read',accessMode:'read only'})
}

export async function searchCounter(tenant:string,{search,page,filter,ids}:z.infer<typeof counterQuery>):Promise<CounterResults>{
  const {index,byId,models}=await snapshot(tenant)
  const results=findParts(index,search,filter)
  const start=page*counterPageSize
  const raw=search.trim()
  const exact=raw?results.filter(({p})=>p.sku===raw||p.barcode===raw):[]
  const make=key(filter.make),model=key(filter.model)
  const list=(k:'make'|'model'|'engine')=>[...new Set(models.filter(row=>
    (k==='make'||!make||row.make===make)&&(k!=='engine'||!model||row.model===model)
  ).map(row=>row.v[k]))].sort((a,b)=>a.localeCompare(b,'tr'))
  return {matches:results.slice(start,start+counterPageSize),total:results.length,
    pinned:ids.flatMap(id=>byId.get(id)??[]),exact:exact.length===1?exact[0].p:null,
    options:{make:list('make'),model:list('model'),engine:list('engine')}}
}
