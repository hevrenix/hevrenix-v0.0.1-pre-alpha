import {describe,it,expect} from 'vitest'
import {makeWorkbook,readCatalog,readPrices} from '../../../lib/excel'
import {catalogColumns,columns,priceColumns,previewPrices,priceChanges} from '../../../lib/product-import'

async function file(headers:string[],rows:(string|number)[][]){
  return new Uint8Array(await makeWorkbook([{title:'Ürünler',headers,rows}])).buffer
}
const base=['0002','Filtre','000099','Adet',5,10,20,3,'Test']
const product={id:'A',sku:'0002',barcode:'000099',status:'active',costPrice:5,salePrice:10}
describe('Excel parça ve fiyat aktarımı',()=>{
  it('reads both catalog formats without dropping leading zeros',async()=>{
    expect((await readCatalog(await file(columns,[base])))[0].sku).toBe('0002')
    const [row]=await readCatalog(await file(catalogColumns,[[...base,'0003','012; 034','R2','G']]))
    expect(row).toMatchObject({makerCode:'0003',oem:['012','034'],shelf:'R2',group:'G'})
  })
  it('preserves actual row numbers when a cell is invalid',async()=>{
    await expect(readPrices(await file(priceColumns,[[],['0002',10,0]]))).rejects.toThrow('Satır 3')
    await expect(readPrices(await file(priceColumns,[[2,10,15]]))).rejects.toThrow('metin')
    await expect(readPrices(await file(priceColumns,[['0002',10,15.333]]))).rejects.toThrow('Satır 2')
  })
  it('reports duplicate and missing SKUs and excludes unchanged rows',async()=>{
    const rows=await readPrices(await file(priceColumns,[['0002',5,10],['0002',5,12],['0004',1,2]]))
    const result=previewPrices(rows,[product])
    expect(result.changes).toHaveLength(0)
    expect(result.errors).toHaveLength(2)
    const {changes}=previewPrices([rows[1]],[product])
    expect(changes[0]).toMatchObject({oldSale:10,salePrice:12})
    expect(priceChanges.safeParse([...changes,...changes]).success).toBe(false)
  })
})
