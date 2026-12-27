import {and,eq,sql} from 'drizzle-orm'
import {z} from 'zod'
import {db} from '../db/client'
import {counterVersions,products,stockMovements} from '../db/schema'
import {counterPageSize,findParts,key,partTerms,prepareParts,type CounterResults} from '../../lib/auto-parts'

const field=z.string().max(90)
export const counterQuery=z.object({
  search:z.string().max(160),page:z.number().int().min(0).max(100000),
  ids:z.array(z.string().min(1).max(20)).max(502),
  filter:z.object({make:field,model:field,engine:field,group:field,year:z.string().regex(/^\d{0,4}$/),
    stock:z.boolean(),critical:z.boolean()}),
})

type Index=ReturnType<typeof prepareParts>
// Keep positions in catalogue order. Every text match (including a concatenated
// OEM code) contains every word, but years and engine sizes need special handling.
export function partCandidates(index:Index) {
  const postings=new Map<string,number[]>()
  let count=0
  for (const [i,row] of index.entries()) {
    for (const field of [...row.codes,row.label,...row.vehicles.map(v=>v.words)]) {
      for(let j=0;j+2<field.length;j++){
        const gram=field.slice(j,j+3)
        if(gram.includes(' ')) continue
        let positions=postings.get(gram)
        if(!positions) postings.set(gram,positions=[])
        if(positions.at(-1)===i) continue
        if(++count>4000000) return {count:0,select:(_search:string)=>undefined}
        positions.push(i)
      }
    }
  }
  return {count,select(search:string){
    let best:number[]|undefined
    for(const word of partTerms(search).words){
      for(let j=0;j+2<word.length;j++){
        const positions=postings.get(word.slice(j,j+3))
        if(!positions) return []
        if(!best||positions.length<best.length) best=positions
      }
    }
    return best
  }}
}
function buildIndex(index:Index){
  const byId=new Map(index.map(({p})=>[p.id,p]))
  const models=new Map<string,Pick<Index[number]['vehicles'][number],'make'|'model'|'v'>>()
  let weight=index.length
  for(const row of index){
    weight+=row.vehicles.length+row.codes.length+(row.p.part?.offers.length??0)
    for(const v of row.vehicles) models.set(JSON.stringify([v.v.make,v.v.model,v.v.engine]),v)
  }
  const candidates=partCandidates(index)
  return {index,byId,models:[...models.values()],weight:weight+Math.ceil(candidates.count/64),candidates}
}

// One bounded process cache. Recheck both tables in the same snapshot before reuse.
type Snapshot=ReturnType<typeof buildIndex>
const cache=new Map<string,{cards?:string;stock?:string;data:Snapshot;expires:number}>()
const budget=250000
async function snapshot(tenant:string){
  return db.transaction(async tx=>{
    const scope=and(eq(products.tenantId,tenant),eq(products.status,'active'))
    const [version]=await tx.select().from(counterVersions).where(eq(counterVersions.tenantId,tenant))
    const hit=cache.get(tenant)
    const sameCards=hit&&hit.expires>Date.now()&&hit.cards===version?.cards
    if(sameCards&&hit.stock===version?.stock) return hit.data
    const balances=tx.select({id:stockMovements.productId,
      qty:sql<string>`sum(case when ${stockMovements.type}='out' then -${stockMovements.qty} else ${stockMovements.qty} end)`.as('balance')
    }).from(stockMovements).where(eq(stockMovements.tenantId,tenant)).groupBy(stockMovements.productId).as('balances')
    if(sameCards){
      const current=await tx.select().from(balances)
      const stock=new Map(current.map(r=>[r.id,Number(r.qty)]))
      const index=hit.data.index.map(row=>{
        const qty=stock.get(row.p.id)??0
        return row.p.stock===qty?row:{...row,p:{...row.p,stock:qty}}
      })
      const data={...hit.data,index,byId:new Map(index.map(({p})=>[p.id,p]))}
      cache.set(tenant,{...hit,data,stock:version?.stock})
      return data
    }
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
      cache.set(tenant,{data,cards:version?.cards,stock:version?.stock,expires:Date.now()+120000})
    }
    return data
  },{isolationLevel:'repeatable read',accessMode:'read only'})
}

export async function searchCounter(tenant:string,{search,page,filter,ids}:z.infer<typeof counterQuery>):Promise<CounterResults>{
  const {index,byId,models,candidates}=await snapshot(tenant)
  const idsToCheck=candidates.select(search)
  const results=findParts(idsToCheck && idsToCheck.length<index.length ? idsToCheck.map(i=>index[i]) : index,search,filter)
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
