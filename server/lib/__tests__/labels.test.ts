import {expect,it} from 'vitest'
import {conflicts,encodeLabel,labelPages} from '../../../lib/labels'

it('encodes numeric barcodes and SKU with quiet zones, rejecting unsupported or dense values',()=>{
  const seen=new Set<string>()
  const code=encodeLabel('000123456','roll',seen)
  expect(code.modules).toBe(121)
  expect(code.path).toMatch(/^M10 /)
  expect(encodeLabel('TT-100','a4',seen).error).toBeUndefined()
  for(const bad of ['','   ','Ç-01','ABC\n','X'.repeat(40)])
    expect(encodeLabel(bad,'roll',seen).error).toBeTruthy()
})
it('detects cross-product collisions without counting a single product twice',()=>{
  const item={sku:'AA',barcode:'AA',status:'active'} as const
  expect(conflicts([item,{...item,status:'passive'}]).size).toBe(0)
  const bad=conflicts([item,{...item,sku:'BB'}])
  expect(encodeLabel('AA','a4',bad).error).toBeTruthy()
})
it('preserves copy order and unused positions across sheets',()=>{
  const pages=labelPages([2,1],'a4',23)
  expect(pages[0]).toEqual([...Array(23).fill(-1),0])
  expect(pages[1]).toEqual([0,1])
  expect(labelPages([2,1],'roll',0)).toEqual([[0],[0],[1]])
  expect(labelPages([24],'a4',0)).toHaveLength(1)
  expect(labelPages([500],'a4',0)).toHaveLength(21)
  for(const invalid of [[501],[1.5],[0],[500,1]]) expect(labelPages(invalid,'a4',0)).toEqual([])
})
