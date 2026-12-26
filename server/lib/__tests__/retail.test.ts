import {it,expect} from 'vitest'
import {cashDifference,retailTotals} from '../../../lib/retail'

it('rounds once for the invoice including mixed tax rates',()=>{
  expect(retailTotals([{quantity:1,price:0.02,tax:20},{quantity:1,price:0.02,tax:10}]))
    .toEqual({net:BigInt(4),tax:BigInt(1),gross:BigInt(5)})
  expect(retailTotals([{quantity:2,price:42.75,tax:20}]).gross).toBe(BigInt(10260))
})
it('distinguishes exact cash, insufficient cash and invalid input',()=>{
  const gross=BigInt(5130)
  expect(cashDifference(gross,'51,30')).toBe(BigInt(0))
  expect(cashDifference(gross,'51.29')).toBe(BigInt(-1))
  expect(cashDifference(gross,'100')).toBe(BigInt(4870))
  for(const value of ['','-10','5.001','1e4']) expect(cashDifference(gross,value)).toBeNull()
})
