export type Demand = {
  unit: string
  sold: number
  stock: number
  incoming: number
  minimum: number
}

export function planOrder(row: Demand, days: number, horizon: number) {
  // Stock and sales use three decimal places. Round only after subtracting inbound stock.
  const whole = /^(adet|takım|set|çift|kutu|paket)$/iu.test(row.unit.trim().toLocaleLowerCase('tr'))
  const scale = whole ? 1000 : 1
  const sales = Math.max(0, Math.round(row.sold * 1000))
  const target = Math.max(row.minimum * 1000, Math.ceil(sales * horizon / (days * scale)) * scale)
  const shortage = target - Math.round(row.stock * 1000)
  const remaining = shortage - Math.round(row.incoming * 1000)
  return {
    target: target / 1000,
    shortage: Math.max(0, shortage) / 1000,
    quantity: Math.max(0, Math.ceil(remaining / scale)) * scale / 1000,
    coverage: sales ? Math.floor(Math.max(0, Math.round(row.stock * 1000)) * days / sales) : null,
  }
}

export type Suggestion = Demand & ReturnType<typeof planOrder> & {
  id: string
  name: string
  sku: string
  codes: string
  shelf: string
  cost: number
  tax: number
  late: boolean
}
