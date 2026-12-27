import { describe, expect, it } from 'vitest'
import { planOrder } from '../../../lib/reorder'

const row = { unit: 'Adet', sold: 31, minimum: 4, stock: 2, incoming: 3 }

describe('purchase planning', () => {
  it('rounds up discrete parts and subtracts outstanding orders', () => {
    expect(planOrder(row, 30, 14)).toEqual({ target: 15, shortage: 13, quantity: 10, coverage: 1 })
  })
  it('uses minimum stock even without recent sales', () => {
    expect(planOrder({...row, sold: 0, incoming: 0}, 30, 14)).toMatchObject({quantity: 2, coverage: null})
    expect(planOrder({...row, sold: 0, minimum: 0}, 30, 14).quantity).toBe(0)
  })
  it('never reorders a covered shortage', () => {
    expect(planOrder({...row, incoming: 13}, 30, 14).quantity).toBe(0)
  })
  it('keeps fractional units without floating point residue', () => {
    const kg = {...row, unit: 'kg', sold: 0.3, stock: 0.1, incoming: 0.2, minimum: 0}
    expect(planOrder(kg, 7, 7).quantity).toBe(0)
    expect(planOrder(kg, 7, 14).quantity).toBe(0.3)
  })
})
