import { expect, it } from 'vitest'
import { openSales, repeatSale, termDate } from '../../../lib/wholesale'
import type { Invoice } from '../../../lib/data/invoices'
import { quote, standard, totals, returnPreview, type WholesaleState } from '../../../lib/trade'
import {warrantyEnd,openClaims,availableToReturn} from '../../../lib/trade'

it('clamps warranty dates to the last day of the target month',()=>{
  expect(warrantyEnd('2024-02-29',12)).toBe('2025-02-28')
  expect(warrantyEnd('2023-12-31',2)).toBe('2024-02-29')
  expect(warrantyEnd('2024-01-01',0)).toBeNull()
})

it('reserves pending claims and releases only the matching case',()=>{
  const items=[quote('a',100,2000,standard,3,'base')]
  const s:WholesaleState={...totals(items),items,returned:{},received:0,requestId:'sale',fingerprint:'x',stage:'delivered',movements:[]}
  const m={author:'user',time:'',date:'2026-03-01',note:'defect',cash:0,net:0,credit:0,fingerprint:'x'}
  for(const requestId of ['1','2']) s.movements.push({...m,kind:'claim',requestId,productId:'a',quantity:1})
  expect(availableToReturn(s,'a')).toBe(1)
  expect(returnPreview(s,'a',2)).toBeNull()
  expect(returnPreview(s,'a',2,'1')).toBeNull()
  expect(returnPreview(s,'a',1,'1')).toMatchObject({credit:120,refund:0})
  s.movements.push({...m,kind:'release',resolution:'rejected',requestId:'3',claimId:'1'})
  expect(openClaims(s).map(c=>c.id)).toEqual(['2'])
  expect(availableToReturn(s,'a')).toBe(2)
  expect(returnPreview(s,'a',1,'1')).toBeNull()
})

const sale: Invoice = {
  id:'1', customer:'A', issueDate:'2026-12-01', dueDate:'2026-12-31', status:'sent', note:'',
  lines:[{productId:'p', product:'Koli', quantity:3, unitPrice:100, taxRate:20}],
}

it('carries exact calendar terms through leap days and year end', () => {
  expect(termDate('2028-02-28', 1)).toBe('2028-02-29')
  expect(termDate('2026-12-31', 30)).toBe('2027-01-30')
})
it('excludes paid, cancelled and draft sales and counts due today as current', () => {
  const result = openSales([sale,{...sale,status:'draft'},{...sale,status:'paid'},
    {...sale,status:'cancelled'},{...sale,id:'2',dueDate:'2026-12-30'}],'2026-12-31')
  expect(result.total).toBe(72000)
  expect(result.late).toBe(36000)
  expect(result.rows[0].id).toBe('2')
})
it('merges repeated products without copying old prices and rejects incomplete baskets', () => {
  expect(repeatSale({...sale,lines:[...sale.lines,...sale.lines]},new Set(['p']))).toEqual({p:6})
  expect(repeatSale(sale,new Set())).toBeNull()
})

it('prices packs and boxes by base quantity, applying volume only at threshold',()=>{
  const rule={...standard,pack:4,box:5,special:1001,dealer:1000,minimum:20,volume:500}
  expect(quote('a',1500,2000,rule,4,'pack')).toMatchObject({quantity:16,price:901})
  expect(quote('a',1500,2000,rule,1,'box')).toMatchObject({quantity:20,price:856})
})

it('credits the final kuruş exactly across split returns',()=>{
  const items=[quote('a',1,2000,standard,3,'base')]
  const s:WholesaleState={...totals(items),items,returned:{},received:4,requestId:'sale',fingerprint:'x',stage:'ready',movements:[]}
  let refunded=0
  for (let n=0;n<3;n++) {
    const next=returnPreview(s,'a',1)!
    refunded+=next.refund
    s.received-=next.refund
    s.net=next.net
    s.gross=next.gross
    s.returned=next.returned
  }
  expect(refunded).toBe(4)
  expect(returnPreview(s,'a',1)).toBeNull()
})
