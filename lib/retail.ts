import {parseAmount} from './journal'

export type RetailLine={quantity:number;price:number;tax:number}
export function retailTotals(items:RetailLine[]){
  let net=BigInt(0),weighted=BigInt(0)
  for(const item of items){
    const amount=BigInt(Math.round(item.price*100))*BigInt(item.quantity)
    net+=amount
    weighted+=amount*BigInt(Math.round(item.tax*100))
  }
  const tax=(weighted+BigInt(5000))/BigInt(10000)
  return {net,tax,gross:net+tax}
}

export function cashDifference(gross:bigint,input:string){
  const cents=parseAmount(input.trim())
  return cents===''?null:BigInt(cents)-gross
}
