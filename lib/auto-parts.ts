import { z } from 'zod'
import type { Product } from './data/products'

const text = z.string().trim().min(1).max(90)
const year = z.number().int().min(1900).max(2100)
export const fitmentSchema = z.object({
  make:text, model:text, engine:text, from:year, to:year, source:text,
}).refine(v=>v.from<=v.to)
export const partSchema = z.object({
  oem:z.array(text).max(40),
  makerCode:z.string().trim().max(90),
  group:z.string().trim().max(80),
  shelf:z.string().trim().max(50),
  vehicles:z.array(fitmentSchema).max(80),
  warranty:z.number().int().min(0).max(240),
  offers:z.array(z.object({
    supplier:text, date:z.iso.date(), currency:z.enum(['TRY','EUR','USD']),
    price:z.number().positive().max(1e8).multipleOf(0.01),
    rate:z.number().positive().max(10000),
  })).max(20),
})
export type Part = z.infer<typeof partSchema>
export type Vehicle = Part['vehicles'][number]
export type PartRecord = Part & {revision:string}
export const blankPart:Part={oem:[],makerCode:'',group:'',shelf:'',vehicles:[],warranty:0,offers:[]}
export function key(value:string) {
  return value.toLowerCase().replaceAll('ı','i').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'')
}
export function groupKey(value:string) {
  return value.trim().toLocaleUpperCase('tr-TR')
}
export const offerCost=(o:Part['offers'][number])=>Math.round(o.price*(o.currency==='TRY'?1:o.rate)*100)/100

export type Filter = {make:string;model:string;engine:string;year:string;group:string;stock:boolean;critical:boolean}
export const clearFilter:Filter={make:'',model:'',engine:'',year:'',group:'',stock:false,critical:false}
export const counterPageSize=40
export type CounterResults={
  matches:ReturnType<typeof findParts>
  total:number
  pinned:Product[]
  options:Record<'make'|'model'|'engine',string[]>
  exact:Product|null
}
export function fits(v:Vehicle,f:Filter) {
  return (!f.make||key(v.make)===key(f.make)) && (!f.model||key(v.model)===key(f.model))
    && (!f.engine||key(v.engine)===key(f.engine)) && (!f.year||(Number(f.year)>=v.from&&Number(f.year)<=v.to))
}

export function prepareParts(catalog:Product[]) {
  return catalog.map(p=>{
    const part=p.part??blankPart
    const codes=[p.sku,p.barcode,part.makerCode,...part.oem].map(key).filter(Boolean)
    const label=[p.name,p.brand,part.shelf,part.group].map(key).join(' ')
    const vehicles=part.vehicles.map(v=>({
      v, make:key(v.make), model:key(v.model), engine:key(v.engine),
      words:[v.make,v.model,v.engine].map(key).join(' '),
      sizes:Array.from(v.engine.replaceAll(',','.').match(/\b\d{1,2}\.\d{1,2}(?!\d)/g)??[]),
    }))
    return {p,codes,label,vehicles,group:groupKey(part.group)}
  })
}

export function partTerms(search:string) {
  const raw=search.trim()
  const full=key(raw)
  const tokens=raw.split(/\s+/)
  const years=tokens.filter(w=>/^(19|20)\d\d$/.test(w)).map(Number)
  const sizes=tokens.filter(w=>/^\d{1,2}[.,]\d{1,2}$/.test(w)).map(w=>w.replace(',','.'))
  const words=tokens.filter(w=>!years.includes(Number(w))&&!sizes.includes(w.replace(',','.'))).map(key).filter(Boolean)
  return {raw,full,tokens,years,sizes,words}
}

export function findParts(index:ReturnType<typeof prepareParts>, search:string,f:Filter) {
  const {raw,full,tokens,years,sizes,words}=partTerms(search)
  if (raw&&!full) return []
  const make=key(f.make),model=key(f.model),engine=key(f.engine),year=Number(f.year),group=groupKey(f.group)
  const scoped=!!(f.make||f.model||f.year||f.engine)
  const results:{p:Product;rank:number;matched:Vehicle[];vehicleSearch:boolean;year:string}[]=[]
  for(const {p,codes,label,vehicles,group:g} of index) {
    if (group && g!==group) continue
    if (f.stock && p.stock<=0 || f.critical && p.stock>p.reorderPoint) continue
    const exact=!!full&&!sizes.length&&(!years.length||tokens.length===1)&&codes.includes(full)
    const direct=!full||exact||codes.some(code=>code.includes(full))
    const vehicleWords=direct?[]:words.filter(w=>vehicles.some(row=>row.words.includes(w))||
      (!label.includes(w)&&!codes.some(c=>c.includes(w))))
    const vehicleSearch=scoped||!!vehicleWords.length||!!sizes.length||(!exact&&!!years.length)
    const matched=vehicleSearch?vehicles.filter(row=>
      (!make||row.make===make)&&(!model||row.model===model)&&(!engine||row.engine===engine)&&
      (!f.year||year>=row.v.from&&year<=row.v.to)&&
      (exact||years.every(y=>y>=row.v.from&&y<=row.v.to))&&
      sizes.every(s=>row.sizes.includes(s))&&vehicleWords.every(w=>row.words.includes(w))
    ).map(row=>row.v):p.part?.vehicles??blankPart.vehicles
    if (vehicleSearch&&!matched.length) continue
    results.push({p,rank:exact?0:direct?1:2,matched,vehicleSearch,year:f.year||(!exact&&years.length?String(years[0]):'')})
  }
  return results.sort((a,b)=>a.rank-b.rank||Number(b.p.stock>0)-Number(a.p.stock>0))
}
