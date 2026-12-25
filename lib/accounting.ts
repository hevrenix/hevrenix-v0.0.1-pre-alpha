export const accounts = {
  '610': 'Satıştan iadeler',
  '100': 'Kasa', '102': 'Bankalar', '120': 'Alıcılar',
  '391': 'Hesaplanan KDV', '600': 'Yurt içi satışlar',
}
type Code = keyof typeof accounts
export type Source = {
  movements?: import('./trade').Movement[] | null
  id: string
  customer: string
  issued: string
  status: string
  net: string
  gross: string
  payments: { id: string; date: string; amount: string; currency: string; kind: string; direction: string }[]
}
export type Posting = { date: string; invoice: string; document: string; customer: string; code: Code; debit: bigint; credit: bigint }
const zero = BigInt(0)

// SQL sends integer kuruş as strings so JSON cannot lose precision.
export function salesLedger(sources: Source[], from = '', to = '') {
  const lines: Posting[] = []
  const issues: { invoice: string; date: string; reason: string }[] = []
  const inRange = (date: string) => (!from || date >= from) && (!to || date <= to)
  for (const row of sources) {
    const { id: invoice, customer, issued, payments } = row
    const warn = (reason: string) => {
      if (inRange(issued) || payments.some(p => inRange(p.date))) issues.push({ invoice, date: issued, reason })
    }
    const net = BigInt(row.net)
    const gross = BigInt(row.gross)
    if (net <= zero || gross < net) {
      warn('Fatura tutarını ve vergi satırlarını kontrol edin.')
      continue
    }
    const post = (date: string, document: string, code: Code, debit: bigint, credit = zero) => {
      if (inRange(date)) lines.push({ date, invoice, document, customer, code, debit, credit })
    }
    post(issued, invoice, '120', gross)
    post(issued, invoice, '600', zero, net)
    if (gross > net) post(issued, invoice, '391', zero, gross - net)
    if (row.movements) {
      let remaining = gross
      for (const m of row.movements) {
        if (m.kind !== 'return') continue
        const amount = BigInt(m.credit)
        const base = BigInt(m.net)
        post(m.date, m.requestId, '610', base)
        if (amount > base) post(m.date, m.requestId, '391', amount-base)
        post(m.date, m.requestId, '120', zero, amount)
        remaining -= amount
      }
      for (const p of payments) {
        const value = BigInt(p.amount)
        if (p.currency !== 'TRY' || !['cash','bank'].includes(p.kind) || p.date < issued ||
            !['income','expense'].includes(p.direction) || value <= zero) {
          warn('Toptan satış hareketini kontrol edin.')
          continue
        }
        const refund = p.direction === 'expense'
        const account = p.kind === 'cash' ? '100' : '102'
        post(p.date,p.id,refund ? '120' : account,value)
        post(p.date,p.id,refund ? account : '120',zero,value)
        remaining += refund ? value : -value
      }
      if (remaining < zero || (remaining === zero) !== (row.status === 'paid')) warn('Toptan satış bakiyesi uyuşmuyor.')
      continue
    }
    if (!payments.length && row.status !== 'paid') continue
    if (row.status !== 'paid' || payments.length !== 1) {
      warn('Ödeme durumu ile bağlı hareket sayısı uyuşmuyor.')
      continue
    }
    const p = payments[0]
    if (p.currency !== 'TRY' || !['cash', 'bank'].includes(p.kind) ||
        p.direction !== 'income' || BigInt(p.amount) !== gross || p.date < issued) {
      warn('Tahsilatın hesabını, tarihini ve tutarını kontrol edin.')
      continue
    }
    post(p.date, p.id, p.kind === 'cash' ? '100' : '102', gross)
    post(p.date, p.id, '120', zero, gross)
  }
  lines.sort((a, b) => a.date.localeCompare(b.date) || a.invoice.localeCompare(b.invoice))
  const totals = new Map<Code, { debit: bigint; credit: bigint }>()
  let debit = zero
  let credit = zero
  for (const line of lines) {
    const sum = totals.get(line.code) ?? { debit: zero, credit: zero }
    sum.debit += line.debit
    sum.credit += line.credit
    totals.set(line.code, sum)
    debit += line.debit
    credit += line.credit
  }
  const balance = Array.from(totals, ([code, sum]) => ({
    code, ...sum, net: sum.debit - sum.credit,
  })).sort((a, b) => a.code.localeCompare(b.code))
  return { lines, balance, issues, debit, credit }
}
