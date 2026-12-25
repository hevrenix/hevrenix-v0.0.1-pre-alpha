import {describe,expect,it} from 'vitest'
import {blankPart,clearFilter,findParts,prepareParts,partSchema,offerCost} from '../../../lib/auto-parts'
import type {Product} from '../../../lib/data/products'

const car={make:'Fiat',model:'Egea',engine:'1.3 Multijet',from:2015,to:2019,source:'Yapay test verisi'}
const p:Product={
  id:'p',sku:'OE-1',brand:'Örnek',name:'Yağ filtresi',unit:'Adet',barcode:'00123',category:'',costPrice:1,
  salePrice:2,stock:3,reorderPoint:1,status:'active',description:'',createdAt:'',supplierPrice:1,taxRate:20,
  part:{...blankPart,revision:'test',group:'G',shelf:'C-04',oem:['00.442-F'],makerCode:'X-991',
    vehicles:[car,{...car,make:'Demo',model:'B',engine:'2.0',from:2020,to:2024}]},
}
const index=prepareParts([p,{...p,id:'b',sku:'AA-2',stock:0,part:{...blankPart,group:'G',revision:'b'}}])
const find=(s:string,filter:Partial<typeof clearFilter>={})=>findParts(index,s,{...clearFilter,...filter}).map(r=>r.p.id)
describe('Oto parça tezgâhı',()=>{
  it('keeps engine and year constraints independent of barcode and product name',()=>{
    const rows=prepareParts([{...p,name:'Fiat filtre',barcode:'0020202113'}])
    for(const q of ['Fiat 2.0','Egea 2021','Egea 2,0','1.30','2025'])
      expect(findParts(rows,q,clearFilter)).toHaveLength(0)
    expect(findParts(rows,'Egea 1,3 2016',clearFilter)[0]).toMatchObject({matched:[car],year:'2016'})
    expect(findParts(rows,'0020202113',clearFilter)[0].rank).toBe(0)
  })
  it('searches codes, rack, normalized Turkish and a single vehicle row',()=>{
    for (const q of ['00 442f','X991','C04','2015 Fiat Egea 1.3 Multijet yag filtresi']) expect(find(q)).toEqual(['p'])
    expect(find('2021 Fiat Egea')).toEqual([])
    expect(find('Egea 2.0')).toEqual([])
    expect(find('00.442-F',{year:'2019',engine:'1.3 Multijet'})).toEqual(['p'])
    expect(find('00.442-F',{year:'2020',engine:'1.3 Multijet'})).toEqual([])
  })
  it('preserves the vehicle filter on alternatives and separates low stock',()=>{
    expect(find('',{group:'G'})).toEqual(['p','b'])
    expect(find('',{group:'G',model:'Egea'})).toEqual(['p'])
    expect(find('',{critical:true})).toEqual(['b'])
    expect(find('',{stock:true})).toEqual(['p'])
  })
  it('rejects unverifiable rows and compares manual FX prices in TRY',()=>{
    expect(partSchema.safeParse({...blankPart,vehicles:[{...car,source:''}]}).success).toBe(false)
    expect(partSchema.safeParse({...blankPart,vehicles:[{...car,to:2010}]}).success).toBe(false)
    expect(offerCost({date:'2026-01-01',supplier:'A',currency:'EUR',price:2.5,rate:51})).toBe(127.5)
  })
})
