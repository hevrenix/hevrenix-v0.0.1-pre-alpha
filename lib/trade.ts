export type Terms = {
  pack: number
  box: number
  special: number | null
  dealer: number
  minimum: number
  volume: number
}
export const standard: Terms = { pack:1, box:1, special:null, dealer:0, minimum:0, volume:0 }
export type Unit = 'base' | 'pack' | 'box'
export type TradeItem = {
  part?:{sku:string;brand:string;makerCode:string;oem:string[];shelf:string;warranty:number;vehicle?:import('./auto-parts').Vehicle}
  id:string
  unit:Unit
  count:number
  quantity:number
  price:number
  tax:number
}
export type Movement = {
  fingerprint:string
  kind:'payment'|'return'|'ship'|'deliver'|'claim'|'supplier'|'release'
  claimId?:string
  serial?:string
  resolution?:'repaired'|'rejected'
  requestId:string
  author:string
  date:string
  time:string
  note:string
  cash:number
  credit:number
  net:number
  productId?:string
  quantity?:number
  account?:string
}
export type WholesaleState = {
  customerVehicle?:{id:string;revision:string}
  requestId:string
  fingerprint:string
  items:TradeItem[]
  movements:Movement[]
  stage:'ready'|'shipped'|'delivered'
  returned:Record<string,number>
  damaged?:Record<string,number>
  received:number
  gross:number
  net:number
}
export type Rule = {customerId:string;productId:string;terms:Terms}
export type TradeData = {
  rules:Rule[]
  costs:{invoice:string;product:string;cost:string|null}[]
  accounts:{id:string;name:string}[]
}
export function factor(unit:Unit, terms:Terms) {
  return unit === 'box' ? terms.pack * terms.box : unit === 'pack' ? terms.pack : 1
}

// Prices in kuruş, rates in basis points. Apply both discounts before rounding.
export function quote(id:string, list:number, tax:number, terms:Terms, count:number, unit:Unit):TradeItem {
  const quantity = count * factor(unit,terms)
  const discount = terms.minimum > 0 && quantity >= terms.minimum ? terms.volume : 0
  const numerator = BigInt(terms.special ?? list)*BigInt(10000-terms.dealer)*BigInt(10000-discount)
  const price = Number((numerator+BigInt(50000000))/BigInt(100000000))
  return {id, quantity, count, unit, price, tax}
}

// Recompute the remaining invoice so splitting returns cannot accumulate rounding differences.
export function totals(items:TradeItem[], returned:Record<string,number> = {}) {
  let net = BigInt(0), gross = BigInt(0)
  for (const item of items) {
    const qty = item.quantity - (Object.hasOwn(returned,item.id) ? returned[item.id] : 0)
    const amount = BigInt(qty)*BigInt(item.price)
    net += amount
    gross += amount*BigInt(10000+item.tax)
  }
  return {net:Number(net), gross:Number((gross+BigInt(5000))/BigInt(10000))}
}

export function openClaims(state:WholesaleState){
  const active=new Map<string,{id:string;productId:string;quantity:number;date:string;note:string;serial?:string;supplier?:string}>()
  for(const m of state.movements){
    if(m.kind==='claim'&&m.productId&&m.quantity){
      active.set(m.requestId,{id:m.requestId,productId:m.productId,quantity:m.quantity,date:m.date,note:m.note,serial:m.serial})
    }else if(m.claimId){
      const claim=active.get(m.claimId)
      if(claim&&m.kind==='supplier') claim.supplier=m.note
      if(m.kind==='return'||m.kind==='release') active.delete(m.claimId)
    }
  }
  return [...active.values()]
}

export function availableToReturn(state:WholesaleState,id:string){
  const sold=state.items.find(item=>item.id===id)?.quantity??0
  const pending=openClaims(state).reduce((n,c)=>n+(c.productId===id?c.quantity:0),0)
  return sold-(state.returned[id]??0)-pending
}

export function warrantyEnd(date:string,months?:number){
  if(!months) return null
  const [year,month,day]=date.split('-').map(Number)
  const last=new Date(Date.UTC(year,month+months,0))
  last.setUTCDate(Math.min(day,last.getUTCDate()))
  return last.toISOString().slice(0,10)
}

export function returnPreview(state:WholesaleState, id:string, quantity:number,claimId?:string) {
  if(claimId){
    if(!openClaims(state).some(c=>c.id===claimId&&c.productId===id&&c.quantity===quantity)) return null
  }else if(quantity>availableToReturn(state,id)) return null
  const item = state.items.find(i => i.id === id)
  const prev = Object.hasOwn(state.returned,id) ? state.returned[id] : 0
  if (!item || !Number.isSafeInteger(quantity) || quantity < 1 || prev+quantity > item.quantity) return null
  const returned = {...state.returned,[id]:prev+quantity}
  const amounts = totals(state.items,returned)
  const refund = Math.max(0,state.received-amounts.gross)
  return {returned,...amounts, refund, credit:state.gross-amounts.gross, netCredit:state.net-amounts.net}
}
