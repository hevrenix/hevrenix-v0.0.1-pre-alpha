import { z } from 'zod'

const price = z.number().nonnegative().max(9999999999999.99).multipleOf(0.01)
export const productImport = z.array(z.object({
  sku: z.string().trim().min(2).max(100),
  name: z.string().trim().min(2).max(255),
  barcode: z.string().trim().max(50),
  unit: z.string().trim().min(1).max(30),
  costPrice: price,
  salePrice: price,
  taxRate: price.max(100),
  reorderPoint: z.number().int().min(0).max(2147483647),
  brand: z.string().trim().max(100),
  shelf:z.string().trim().max(50).optional(),
  makerCode:z.string().trim().max(90).optional(),
  oem:z.array(z.string().trim().min(1).max(90)).max(40).optional(),
  group:z.string().trim().max(80).optional(),
})).min(1).max(500).superRefine((rows, context) => {
  for (const key of ['sku','barcode'] as const) {
    const seen = new Set<string>()
    rows.forEach((row, index) => {
      if (!row[key]) return
      if (seen.has(row[key])) context.addIssue({ code: 'custom', path: [index,key], message: 'Tekrarlı kayıt' })
      seen.add(row[key])
    })
  }
})
export type ImportRow = z.infer<typeof productImport>[number]
export const columns = ['SKU','Ürün','Barkod','Birim','Maliyet','Satış fiyatı','KDV (%)','Sipariş eşiği','Marka']
export const catalogColumns = [...columns,'Üretici kodu','OEM','Raf','Muadil grubu']
export const priceColumns = ['SKU','Maliyet','Satış fiyatı']
const priceRow=z.object({sku:z.string().trim().min(2).max(100),costPrice:price,salePrice:price.positive()})
export const priceFile=z.array(priceRow).min(1).max(500)
export const priceChanges=z.array(priceRow.extend({
  id:z.string().min(1).max(100),oldCost:price,oldSale:price,
})).min(1).max(500).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length)
export type PriceChange=z.infer<typeof priceChanges>[number]

type CatalogEntry={sku:string;barcode:string;id:string;costPrice:number;salePrice:number;status:string}
export function previewPrices(rows:z.infer<typeof priceFile>,catalog:CatalogEntry[]) {
  const known=new Map(catalog.map(p=>[p.sku,p]))
  const seen=new Set<string>()
  const changes:PriceChange[]=[]
  const errors:string[]=[]
  for(const row of rows) {
    const p=known.get(row.sku)
    if(seen.has(row.sku)) errors.push(row.sku+' · SKU tekrarlı')
    else if(!p||p.status!=='active') errors.push(row.sku+' · Aktif ürün bulunamadı')
    else if(p.costPrice!==row.costPrice||p.salePrice!==row.salePrice)
      changes.push({...row,id:p.id,oldCost:p.costPrice,oldSale:p.salePrice})
    seen.add(row.sku)
  }
  return {changes,errors}
}
