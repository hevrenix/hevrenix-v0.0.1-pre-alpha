import JsBarcode from 'jsbarcode'
import type {Product} from './data/products'

export const formats={
  a4:{name:'A4 · 24 etiket · 64 × 34 mm',width:64,height:34,capacity:24},
  roll:{name:'Rulo · 50 × 30 mm',width:50,height:30,capacity:1},
}
export type Format=keyof typeof formats
export const labelLimit=500

type Codes=Pick<Product,'barcode'|'sku'|'status'>
export function conflicts(products:Codes[]){
  const seen=new Set<string>(),duplicates=new Set<string>()
  for(const p of products){
    if(p.status!=='active') continue
    for(const code of new Set([p.sku,p.barcode])){
      if(!code) continue
      if(seen.has(code)) duplicates.add(code)
      seen.add(code)
    }
  }
  return duplicates
}

export function encodeLabel(code:string,format:Format,duplicates:Set<string>){
  if(!code||code!==code.trim()||! /^[\x20-\x7e]+$/.test(code))
    return {error:'Kod için standart Latin harfleri, rakamlar veya ASCII işaretleri kullanın.'}
  if(duplicates.has(code)) return {error:'Bu kod birden fazla aktif üründe kullanılıyor.'}
  const target:{encodings?:{data:string}[]}={}
  try{JsBarcode(target,code,{format:'CODE128',displayValue:false})}
  catch{return {error:'Kod oluşturulamadı.'}}
  const bits=target.encodings?.map(e=>e.data).join('')
  if(!bits||!/^[01]+$/.test(bits)) return {error:'Geçerli barkod oluşturulamadı.'}
  // Leave ten quiet modules on both sides and at least 0.25 mm per module.
  const modules=bits.length+20
  if(modules*0.25>formats[format].width-4) return {error:'Kod etikete sığmıyor. Daha geniş etiket veya kısa bir stok kodu seçin.'}
  const path=Array.from(bits.matchAll(/1+/g),m=>'M'+(10+m.index)+' 0h'+m[0].length+'v1H'+(10+m.index)+'Z').join('')
  return {path,modules}
}

export function labelPages(counts:number[],format:Format,skip:number){
  const size=formats[format].capacity
  if(!Number.isInteger(skip)||skip<0||skip>=size||counts.some(n=>!Number.isInteger(n)||n<1||n>labelLimit)
    ||counts.reduce((a,b)=>a+b,0)>labelLimit||!counts.length) return []
  const cells:number[]=Array(skip).fill(-1)
  counts.forEach((n,i)=>{for(let k=0;k<n;k++) cells.push(i)})
  const pages:number[][]=[]
  for(let i=0;i<cells.length;i+=size) pages.push(cells.slice(i,i+size))
  return pages
}
