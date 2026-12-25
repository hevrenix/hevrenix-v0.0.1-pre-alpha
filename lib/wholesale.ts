import { invoiceTotals, type Invoice } from './data/invoices'

export function termDate(day: string, days: number) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function openSales(invoices: Invoice[], today: string) {
  const rows = invoices.filter(i => i.status === 'sent' || i.status === 'overdue')
    .sort((a,b) => a.dueDate.localeCompare(b.dueDate))
  const cents = (items: Invoice[]) => items.reduce((sum,i) =>
    sum + (i.wholesale ? i.wholesale.gross - i.wholesale.received : Math.round(invoiceTotals(i.lines).total * 100)), 0)
  return {rows, total: cents(rows), late: cents(rows.filter(i => i.dueDate < today))}
}

export function repeatSale(invoice: Invoice, activeIds: Set<string>) {
  const quantities: Record<string, number> = Object.create(null)
  for (const line of invoice.lines) {
    const id = line.productId
    if (!id || !activeIds.has(id)) return null
    quantities[id] = Math.round(((quantities[id] ?? 0) + line.quantity) * 1000) / 1000
  }
  return quantities
}
