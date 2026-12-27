'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useErpCollections } from '@/hooks/use-erp-store'
import { useProducts } from '@/hooks/queries/use-products'
import { useCurrentAccounts } from '@/hooks/queries/use-current-accounts'
import { istanbulDate } from '@/lib/data/follow-up'
import { invoiceTotals, type Invoice } from '@/lib/data/invoices'
import type { Quotation } from '@/lib/data/quotations'
import { parseDecimal } from './form-number'

const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' })
const emptyLine = { product: reference(''), quantity: '1', unitPrice: '', taxRate: '20' }

type Named = { id: string; name: string }

// Preserve the document's saved name independently of the text used for lookup.
function reference(name: string, id?: string, text = name, ambiguous = false) {
  return { name, id, text, ambiguous }
}

function buildLookup<T extends Named>(rows: T[], fields: (row: T) => string[]) {
  const matches = new Map<string, T | null>()
  const normalize = (value: string) => value.trim().normalize('NFC').toLocaleLowerCase('tr-TR').replaceAll('ı', 'i')
  const options = rows.map((row) => {
    const parts = [row.name, ...fields(row), row.id].filter(Boolean)
    const label = parts.join(' · ')
    for (const value of [label, ...parts]) {
      const key = normalize(value)
      const previous = matches.get(key)
      matches.set(key, previous === undefined || previous?.id === row.id ? row : null)
    }
    return { id: row.id, label }
  })
  return {
    options,
    resolve(text: string) {
      const match = matches.get(normalize(text))
      return { match, value: reference(match?.name ?? text.trim(), match?.id, text, match === null) }
    },
  }
}

export function documentError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  const translations: Record<string, string> = {
    'Insufficient stock': 'Stok yetersiz. Ürün miktarlarını kontrol edin.',
    'Product not found': 'Ürün bulunamadı. Listeden yeniden seçin.',
    'Current account not found': 'Cari hesap bulunamadı. Listeden yeniden seçin.',
    'Only draft invoices can be updated': 'Yalnızca taslak faturalar düzenlenebilir.',
    'Invoice not found': 'Fatura bulunamadı. Listeyi yenileyin.',
    'Failed to fetch': 'Bağlantı kesildi. Yeniden kaydetmeden önce belge listesini kontrol edin.',
  }
  return translations[message] ?? (message || 'Belge kaydedilemedi.')
}

function dateAfter(date: string, days: number) {
  const next = new Date(date + 'T00:00:00Z')
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

const editorLabels = {
  invoice: {
    path: '/faturalar', title: 'Yeni fatura', name: 'Fatura', party: 'Müşteri',
    issue: 'Fatura tarihi', due: 'Vade tarihi', days: 30, submit: 'Taslağı kaydet',
    hint: 'Taslak ürün stoklarını ayırır. Müşteriye gönderilmez.',
  },
  quotation: {
    path: '/teklifler', title: 'Yeni teklif', name: 'Teklif', party: 'Müşteri',
    issue: 'Teklif tarihi', due: 'Geçerlilik tarihi', days: 14, submit: 'Taslağı kaydet',
    hint: 'Teklif taslağı stok ayırmaz. Müşteriye gönderilmez.',
  },
  purchase: {
    path: '/satin-alma', title: 'Yeni sipariş', name: 'Sipariş', party: 'Tedarikçi',
    issue: 'Sipariş tarihi', due: 'Beklenen teslim', days: 7, submit: 'Siparişi kaydet',
    hint: 'Sipariş kaydedilir. Stok, teslim aldığınız miktar kadar artar.',
  },
}

type EditorProps = { close?: () => void } & (
  | { kind: 'invoice'; invoice?: Invoice; copy?: boolean }
  | { kind: 'quotation'; quotation?: Quotation }
  | { kind: 'purchase'; plan?: import('@/lib/reorder').Suggestion[] }
)

export function DocumentEditor(props: EditorProps) {
  const { kind, close } = props
  const labels = editorLabels[kind]
  const purchase = kind === 'purchase'
  const copy = kind === 'invoice' && props.copy
  const invoice = kind === 'invoice' ? props.invoice : undefined
  const quotation = kind === 'quotation' ? props.quotation : undefined
  const source = invoice ?? quotation
  const existing = copy ? undefined : source
  const {
    products, currentAccounts, warehouses, hydrated, createInvoice, updateInvoice,
    createQuotation, updateQuotation, createPurchaseOrder, refreshPurchases, collectionErrors,
  } = useErpCollections()
  const productQuery = useProducts()
  const accountQuery = useCurrentAccounts()
  const loading = productQuery.isPending || accountQuery.isPending || (purchase && !hydrated)
  const warehouseError = purchase && collectionErrors.warehouses
  const failed = productQuery.isError || accountQuery.isError || !!warehouseError
  const router = useRouter()
  const [customer, setCustomer] = useState(() => reference(source?.customer ?? '', source?.currentAccountId))
  const [issue, setIssue] = useState(() => (!copy && invoice?.issueDate) || quotation?.date || istanbulDate())
  const [due, setDue] = useState(() => (!copy && invoice?.dueDate) || quotation?.validUntil || dateAfter(issue, labels.days))
  const [note, setNote] = useState(source?.note ?? '')
  const [owner, setOwner] = useState('')
  const [depot, setDepot] = useState('')
  const activeWarehouses = warehouses.filter(row => row.status === 'active')
  const warehouseId = depot || (activeWarehouses.length === 1 ? activeWarehouses[0].id : '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const [lines, setLines] = useState(() => source?.lines.length ? source.lines.map((line, id) => ({
    id, product: reference(line.product, line.productId), quantity: String(line.quantity), unitPrice: String(line.unitPrice), taxRate: String(line.taxRate),
  })) : props.kind === 'purchase' && props.plan?.length ? props.plan.map((row, id) => ({
    id, product: reference(row.name, row.id, row.name + ' · ' + row.sku),
    quantity: String(row.quantity), unitPrice: row.cost ? String(row.cost) : '', taxRate: String(row.tax),
  })) : [{ id: 0, ...emptyLine }])
  const nextId = useRef(lines.length)
  const quantityFields = useRef(new Map<number, HTMLInputElement>())
  const catalog = useMemo(() => buildLookup(
    products.filter((product) => product.status === 'active'),
    (product) => [product.sku, product.barcode],
  ), [products])
  const accounts = useMemo(() => buildLookup(
    purchase ? currentAccounts.filter(account => account.type === 'supplier') : currentAccounts,
    account => [account.taxNumber],
  ), [currentAccounts, purchase])
  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products])
  const items = lines.map(({ product, quantity, unitPrice, taxRate }) => ({
    product: product.name.trim(), productId: product.id,
    quantity: parseDecimal(quantity, 3), unitPrice: parseDecimal(unitPrice, 2), taxRate: parseDecimal(taxRate, 2),
  }))
  const totals = invoiceTotals(items)
  const amount = (value: number) => Number.isFinite(value) ? money.format(value) : '—'

  function change(id: number, patch: Partial<typeof emptyLine>) {
    setLines((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row))
  }

  function validate() {
    if (customer.ambiguous) return 'Birden fazla cari eşleşiyor. Listeden cari koduyla seçim yapın.'
    if (!customer.name.trim() || customer.name.length > 255) return labels.party + ' adı 1–255 karakter olmalı.'
    if (!issue || !due || due < issue) return labels.due + ' belge tarihinden önce olamaz.'
    if (purchase && !activeWarehouses.some(row => row.id === warehouseId)) return 'Aktif bir teslim deposu seçin.'
    for (const [index, item] of items.entries()) {
      const row = `${index + 1}. satırda`
      if (lines[index].product.ambiguous) return `${row} birden fazla ürün eşleşiyor. SKU veya barkodla seçim yapın.`
      if (!item.product || item.product.length > 255) return `${row} ürün veya hizmet adı 1–255 karakter olmalı.`
      if (!(item.quantity > 0)) return `${row} miktar pozitif olmalı. En fazla üç ondalık basamak kullanın.`
      if (!(item.unitPrice >= 0)) return `${row} fiyat negatif olamaz. En fazla iki ondalık basamak kullanın.`
      if (!(item.taxRate >= 0 && item.taxRate <= 100)) return `${row} KDV 0–100 arasında, en fazla iki ondalık basamaklı olmalı.`
    }
    if (totals.total >= 1e13) return 'Belge toplamı işlem sınırını aşıyor.'
    return ''
  }

  async function save() {
    if (submitting.current || loading || failed) return
    const validationError = validate()
    setError(validationError)
    if (validationError) return
    submitting.current = true
    setPending(true)
    try {
      const party = customer.name.trim()
      const common = { currentAccountId: customer.id, note: note.trim() }
      let result: { id: string }
      if (purchase) {
        result = await createPurchaseOrder({
          ...common, supplier: party, orderDate: issue, expectedDate: due, warehouseId,
          lines: items.map(({ quantity, ...line }) => ({ ...line, qty: quantity })),
        })
      } else if (kind === 'quotation') {
        const quote = {
          ...common, customer: party, date: issue, validUntil: due, lines: items,
          note: owner.trim() ? [common.note, 'Sorumlu: ' + owner.trim()].filter(Boolean).join('\n') : common.note,
        }
        result = quotation ? await updateQuotation(quotation.id, quote) : await createQuotation(quote)
      } else {
        const draft = {
          ...common, customer: party, issueDate: issue, dueDate: due, lines: items,
          relatedQuotation: copy ? undefined : invoice?.relatedQuotation,
        }
        result = existing ? await updateInvoice(existing.id, draft) : await createInvoice(draft)
      }
      if (!result?.id) throw new Error('Kayıt doğrulanamadı. Belge listesini kontrol edin.')
      toast.success(purchase ? 'Sipariş kaydedildi.' : 'Taslak kaydedildi.')
      if (existing && close) close()
      else router.push(labels.path + '/' + result.id)
    } catch (error) {
      setError(documentError(error))
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <form className="space-y-5" onChange={() => setError('')} onSubmit={(event) => { event.preventDefault(); void save() }}>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="icon" aria-label="Geri dön" disabled={pending}
          onClick={() => close ? close() : router.push(labels.path)}><ArrowLeft /></Button>
        <h1 className="text-2xl font-semibold tracking-tight">{existing?.id ?? labels.title}</h1>
        <span className="rounded-md bg-accent px-2 py-1 text-xs font-medium text-accent-foreground">{purchase ? 'Sipariş' : 'Taslak'}</span>
      </div>
      {copy && invoice && (
        <p className="text-sm text-muted-foreground">{invoice.id} kopyası. Yeni taslak siz kaydedince oluşur.</p>
      )}
      {failed && (
        <div role="alert" className="flex items-center gap-3 text-sm">
          {warehouseError ? 'Depo listesi yüklenemedi.' : 'Ürün veya cari listesi yüklenemedi.'}
          <Button type="button" variant="outline" onClick={() => {
            if (warehouseError) void refreshPurchases()
            if (productQuery.isError) void productQuery.refetch()
            if (accountQuery.isError) void accountQuery.refetch()
          }}>Tekrar dene</Button>
        </div>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <fieldset disabled={pending || loading || failed} className="min-w-0 divide-y rounded-xl border bg-card text-sm">
          <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_9rem_9rem]">
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <label className="flex flex-col gap-2 font-medium">{labels.party}
                <Input id={purchase ? 'purchase-supplier' : kind + '-customer'} className="h-10 font-normal" required list="customers" placeholder="Ad, cari kodu veya vergi no."
                  autoComplete="off" aria-describedby="customer-link" aria-invalid={customer.ambiguous}
                  value={customer.text} onChange={(event) => setCustomer(accounts.resolve(event.target.value).value)} />
              </label>
              <datalist id="customers">{accounts.options.map((item) => <option key={item.id} value={item.label} />)}</datalist>
              <div id="customer-link" className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                {customer.ambiguous ? <span className="text-destructive">Birden fazla cari var. Cari koduyla seçin.</span>
                  : customer.id ? <span>{customer.name} · {customer.id}</span>
                    : customer.name && <span>Cari hesaba bağlı değil</span>}
                {(customer.id || customer.ambiguous) && (
                  <button type="button" className="text-primary underline" onClick={() => {
                    setCustomer(reference(customer.name))
                    setError('')
                  }}>Cari bağını kaldır</button>
                )}
              </div>
            </div>
            <label className="min-w-0 flex flex-col gap-2 font-medium">{labels.issue}
              <Input required type="date" className="h-10 font-normal" value={issue} onChange={(event) => {
                const date = event.target.value
                if (date && (!due || due < date || (issue && due === dateAfter(issue, labels.days)))) setDue(dateAfter(date, labels.days))
                setIssue(date)
              }} />
            </label>
            <label className="min-w-0 flex flex-col gap-2 font-medium">{labels.due}
              <Input required type="date" className="h-10 font-normal" min={issue} value={due} onChange={(event) => setDue(event.target.value)} />
            </label>
            {purchase && <label className="col-span-full grid min-w-0 gap-2 font-medium">Teslim deposu
              <select required className="h-10 w-full min-w-0 truncate rounded-lg border bg-card px-3 font-normal"
                value={warehouseId} onChange={event => setDepot(event.target.value)}>
                <option value="">Depo seçin</option>
                {activeWarehouses.map(row => <option value={row.id} key={row.id}>{row.name} · {row.id}</option>)}
              </select>
            </label>}
            {purchase && !loading && !warehouseError && !activeWarehouses.length && (
              <p role="alert" className="col-span-full text-destructive">Sipariş için önce Stok ekranından depo ekleyin.</p>
            )}
            {kind === 'quotation' && !existing && <label className="col-span-full grid min-w-0 gap-2 font-medium">Sorumlu
              <Input className="h-10 font-normal" value={owner} maxLength={255} placeholder="İsteğe bağlı"
                onChange={event => setOwner(event.target.value)} />
            </label>}
          </div>
          <div className="p-5">
            <h2 className="mb-4 text-base font-semibold">Ürün ve hizmetler</h2>
            <datalist id="products">{catalog.options.map((item) => <option key={item.id} value={item.label} />)}</datalist>
            <div className="divide-y">
              {lines.map((row, index) => (
                <div key={row.id} className="grid grid-cols-[1fr_1.4fr_1fr] items-end gap-3 py-4 first:pt-0 lg:grid-cols-[minmax(0,1fr)_4.5rem_7rem_4.5rem_2rem]">
                  <label className="col-span-3 min-w-0 flex flex-col gap-1.5 text-xs text-muted-foreground lg:col-span-1">
                    Ürün / Hizmet
                    <Input required list="products" className="h-10 text-foreground" placeholder="Ürün, SKU, barkod veya hizmet"
                      autoComplete="off" value={row.product.text} aria-invalid={row.product.ambiguous}
                      aria-describedby={`document-line-${row.id}`}
                      onKeyDown={event => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        // A barcode reader may send Enter immediately after the last digit.
                        event.preventDefault()
                        const quantity = quantityFields.current.get(row.id)
                        quantity?.focus()
                        quantity?.select()
                      }}
                      onChange={(event) => {
                        const { match, value: product } = catalog.resolve(event.target.value)
                        change(row.id, {
                          product,
                          ...(match ? { unitPrice: String(purchase ? match.supplierPrice : match.salePrice), taxRate: String(match.taxRate) }
                            : row.product.id ? { unitPrice: '', taxRate: '20' } : {}),
                        })
                      }} />
                  </label>
                  {(['quantity', 'unitPrice', 'taxRate'] as const).map((key) => (
                    <label key={key} className="min-w-0 flex flex-col gap-1.5 text-xs text-muted-foreground">
                      {{ quantity: 'Miktar', unitPrice: 'Birim fiyat (₺)', taxRate: 'KDV (%)' }[key]}
                      <Input required type="text" inputMode="decimal"
                        ref={key === 'quantity' ? input => {
                          if (input) quantityFields.current.set(row.id, input)
                          else quantityFields.current.delete(row.id)
                        } : undefined}
                        className="h-10 px-2 text-foreground tabular-nums" placeholder="0,00" value={row[key]}
                        onChange={(event) => change(row.id, { [key]: event.target.value })} />
                    </label>
                  ))}
                  <Button type="button" variant="ghost" size="icon" className="mb-1 text-muted-foreground hover:text-destructive max-lg:disabled:hidden"
                    aria-label={(index + 1) + '. satırı sil'} disabled={lines.length === 1}
                    onClick={() => setLines(lines.filter((line) => line.id !== row.id))}><Trash2 /></Button>
                  <div className={`flex min-w-0 flex-wrap justify-end gap-x-4 gap-y-1 text-xs text-muted-foreground lg:col-span-full lg:pr-11 ${lines.length === 1 ? 'col-span-full' : 'col-span-2'}`}>
                    <div id={`document-line-${row.id}`} className="mr-auto flex min-w-0 flex-wrap items-center gap-x-2 wrap-anywhere">
                      {row.product.ambiguous ? <span className="text-destructive">Birden fazla ürün var. SKU veya barkodla seçin.</span>
                        : row.product.id ? <span>{row.product.name} · {productById.get(row.product.id)?.sku || row.product.id}</span>
                          : row.product.name && <span>Hizmet · Stok değişmez</span>}
                      {(row.product.id || row.product.ambiguous) && (
                        <button type="button" className="text-primary underline" onClick={() => {
                          change(row.id, { product: reference(row.product.name) })
                          setError('')
                        }}>Hizmet olarak kullan</button>
                      )}
                    </div>
                    <span>KDV dahil <strong className="ml-1 font-semibold text-foreground tabular-nums">{amount(invoiceTotals([items[index]]).total)}</strong></span>
                  </div>
                </div>
              ))}
            </div>
            <Button type="button" variant="outline" className="text-primary" disabled={lines.length >= 500} onClick={() => {
              setLines([...lines, { id: nextId.current++, ...emptyLine }])
            }}><Plus />Satır ekle</Button>
          </div>
          <div className="p-5">
            <label className="flex flex-col gap-2 font-medium"><span>{labels.name} notu <span className="font-normal text-muted-foreground">(isteğe bağlı)</span></span>
              <Textarea className="font-normal" placeholder="Ödeme koşulları veya açıklama" value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
          </div>
        </fieldset>
        <aside className="space-y-4 rounded-xl border bg-card p-5 text-sm tabular-nums xl:sticky xl:top-24">
          <h2 className="text-base font-semibold">{labels.name} özeti</h2>
          <p className="flex justify-between text-muted-foreground">Ara toplam <span>{amount(totals.subtotal)}</span></p>
          <p className="flex justify-between text-muted-foreground">KDV <span>{amount(totals.tax)}</span></p>
          <div aria-live="polite" className="border-t pt-4">
            <p className="text-xs text-muted-foreground">Genel toplam</p>
            <p className="mt-1 break-words text-2xl font-semibold tracking-tight">{amount(totals.total)}</p>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="h-10 w-full" disabled={pending || loading || failed}><Check />{pending ? 'Kaydediliyor…' : labels.submit}</Button>
          <p className="text-center text-xs text-muted-foreground">{labels.hint}</p>
        </aside>
      </div>
    </form>
  )
}
