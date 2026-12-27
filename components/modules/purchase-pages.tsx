'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { DetailList, MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { PageHeader } from '@/components/shared/page-header'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { istanbulDate } from '@/lib/data/follow-up'
import type { Product } from '@/lib/data/products'
import { purchaseStatusMeta, purchaseTotals, type PurchaseOrder } from '@/lib/data/purchases'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'
import { DocumentEditor } from './document-editor'
import { ExcelExport } from './excel-actions'
import { parseDecimal } from './form-number'
import { searchText } from './product-filter'

function openOrder(order: PurchaseOrder) {
  return ['draft', 'ordered', 'partial'].includes(order.status)
}

function deliveryDate(order: PurchaseOrder) {
  return order.expectedDate ? formatDate(order.expectedDate) : 'Belirtilmedi'
}

function useCatalog(products: Product[]) {
  return useMemo(() => new Map(products.map(product => [product.id, product])), [products])
}

function NewOrderLink() {
  const { isManager } = useAuth()
  return isManager ? <Button render={<Link href="/satin-alma/yeni"><Plus />Yeni sipariş</Link>} /> : null
}

function LoadError({ retry }: { retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
    Siparişler yüklenemedi.
    <Button variant="outline" onClick={() => retry()}>Tekrar dene</Button>
  </div>
}

export function PurchasesPageClient() {
  const { isManager } = useAuth()
  const { purchases, products, hydrated, collectionErrors, refreshPurchases } = useErpCollections()
  const catalog = useCatalog(products)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const today = istanbulDate()
  const overdue = (order: PurchaseOrder) => openOrder(order) && !!order.expectedDate && order.expectedDate < today
  const terms = searchText(query).split(/\s+/)
  const matches = purchases.filter(order => {
    if (status && (status === 'late' ? !overdue(order) : status !== order.status)) return false
    if (!query) return true
    const text = searchText([order.id, order.supplier, order.currentAccountId,
      ...order.lines.flatMap(line => {
        const product = line.productId ? catalog.get(line.productId) : undefined
        return [line.product, line.productId, product?.sku, product?.barcode]
      })].join(' '))
    return terms.every(term => text.includes(term))
  }).sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.id.localeCompare(a.id))
  const receivedTotal = purchases.reduce((sum, order) => sum + purchaseTotals(
    order.lines.map(line => ({...line, qty: line.receivedQty ?? (order.status === 'received' ? line.qty : 0)})),
  ).total, 0)

  return <>
    <PageHeader title="Satın Alma" description="Siparişler ve teslimatlar">
      {hydrated && !collectionErrors.purchases && <ExcelExport name="satin-alma" sheets={() => [{
        title: 'Siparişler',
        headers: ['Sipariş', 'Tedarikçi', 'Cari kodu', 'Sipariş tarihi', 'Beklenen teslim', 'Depo kodu', 'Durum', 'Ara toplam', 'KDV (₺)', 'Toplam'],
        rows: matches.map(order => {
          const totals = purchaseTotals(order.lines)
          return [order.id, order.supplier, order.currentAccountId ?? '', order.orderDate, order.expectedDate,
            order.warehouseId ?? '', purchaseStatusMeta[order.status].label, totals.subtotal, totals.tax, totals.total]
        }),
      }, {
        title: 'Kalemler',
        headers: ['Sipariş', 'SKU', 'Ürün veya hizmet', 'Sipariş miktarı', 'Teslim alınan', 'Kalan', 'Birim fiyat', 'KDV (%)', 'Durum'],
        rows: matches.flatMap(order => order.lines.map(line => {
          const received = line.receivedQty ?? (order.status === 'received' ? line.qty : 0)
          const remaining = order.status === 'cancelled' ? 0 : Math.round((line.qty - received) * 1000) / 1000
          return [order.id, line.productId ? catalog.get(line.productId)?.sku ?? '' : '', line.product, line.qty,
            received, remaining, line.unitPrice, line.taxRate, purchaseStatusMeta[order.status].label]
        })),
      }]} />}
      {isManager && <Button variant="outline" render={<Link href="/satin-alma/oneriler">Satın alma önerileri</Link>} />}
      <NewOrderLink />
    </PageHeader>
    {collectionErrors.purchases ? <LoadError retry={refreshPurchases} />
      : !hydrated ? <p role="status">Siparişler yükleniyor…</p> : <>
        <MetricGrid items={[
          { label: 'Açık sipariş', value: formatNumber(purchases.filter(openOrder).length) },
          { label: 'Kısmen teslim alınan', value: formatNumber(purchases.filter(order => order.status === 'partial').length) },
          { label: 'Geciken teslimat', value: formatNumber(purchases.filter(overdue).length) },
          { label: 'Teslim alınan tutar', value: formatCurrency(receivedTotal) },
        ]} />

        <SectionCard title="Siparişler" description={matches.length + ' kayıt'} contentClassName="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput ariaLabel="Sipariş ara" placeholder="Sipariş no, tedarikçi veya ürün ara"
              value={query} onChange={setQuery} className="min-w-44 flex-1" inputClassName="h-9" />
            <select aria-label="Sipariş durumu" className="h-9 min-w-0 rounded-lg border bg-card px-2 text-sm"
              value={status} onChange={event => setStatus(event.target.value)}>
              <option value="">Tüm durumlar</option>
              <option value="late">Geciken teslimatlar</option>
              {Object.entries(purchaseStatusMeta).map(([value, meta]) =>
                <option key={value} value={value}>{meta.label}</option>)}
            </select>
            {(query || status) && <Button variant="ghost" onClick={() => { setQuery(''); setStatus('') }}>Temizle</Button>}
          </div>
          {!matches.length && <p className="py-8 text-center text-sm text-muted-foreground">
            {purchases.length ? 'Eşleşen sipariş yok.' : 'Henüz sipariş yok.'}
          </p>}
          <div className="divide-y">
            {matches.map(order => {
              const meta = purchaseStatusMeta[order.status]
              return <Link key={order.id} href={'/satin-alma/' + order.id} aria-label={order.id}
                className="grid grid-cols-2 items-center gap-2 py-4 text-sm hover:bg-muted/40 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
                <div className="col-span-full min-w-0 md:col-span-1">
                  <p className="wrap-anywhere font-medium">{order.supplier}</p>
                  <p className="text-xs text-muted-foreground">{order.id} · {formatDate(order.orderDate)}</p>
                </div>
                <div className="text-xs">
                  <p className="text-muted-foreground">{overdue(order) ? 'Teslimat gecikti' : 'Beklenen teslim'}</p>
                  <p className={overdue(order) ? 'text-destructive' : ''}>{deliveryDate(order)}</p>
                </div>
                <Badge className="justify-self-end" variant={meta.variant}>{meta.label}</Badge>
                <p className="col-span-full text-right font-medium tabular-nums md:col-span-1">
                  {formatCurrency(purchaseTotals(order.lines).total)}
                </p>
              </Link>
            })}
          </div>
        </SectionCard>
      </>}
  </>
}

export function NewPurchasePageClient() {
  return <DocumentEditor kind="purchase" />
}

export function PurchaseDetailPageClient() {
  const params = useParams<{ id: string }>()
  const { getPurchaseById, hydrated, collectionErrors, refreshPurchases, warehouses } = useErpCollections()
  const purchase = getPurchaseById(params.id)

  if (collectionErrors.purchases) return <LoadError retry={refreshPurchases} />
  if (!hydrated) return <p role="status">Sipariş yükleniyor…</p>
  if (!purchase) {
    return <SectionCard title="Sipariş bulunamadı">
      <Button render={<Link href="/satin-alma">Sipariş listesine dön</Link>} />
    </SectionCard>
  }

  const meta = purchaseStatusMeta[purchase.status]
  const totals = purchaseTotals(purchase.lines)
  const warehouse = warehouses.find(row => row.id === purchase.warehouseId)
  return <>
    <PageHeader title={purchase.id} description={purchase.supplier}>
      <Button variant="outline" render={<Link href="/satin-alma">Sipariş listesi</Link>} />
      <NewOrderLink />
    </PageHeader>
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <OrderLines key={purchase.id} purchase={purchase} />
      <SectionCard title="Sipariş özeti" description={formatDate(purchase.orderDate)}
        action={<Badge variant={meta.variant}>{meta.label}</Badge>} contentClassName="space-y-4 text-sm">
        <DetailList columns={1} items={[
          { label: 'Tedarikçi', value: purchase.currentAccountId
            ? <Link className="wrap-anywhere text-primary hover:underline" href={'/cari-hesaplar/' + purchase.currentAccountId}>
              {purchase.supplier} · {purchase.currentAccountId}
            </Link> : <span className="wrap-anywhere">{purchase.supplier}</span> },
          { label: 'Beklenen teslim', value: deliveryDate(purchase) },
          { label: 'Teslim deposu', value: warehouse?.name ?? purchase.warehouseId ?? 'Varsayılan depo' },
        ]} />
        <div className="space-y-2 tabular-nums">
          <p className="flex justify-between text-muted-foreground">Ara toplam <span>{formatCurrency(totals.subtotal)}</span></p>
          <p className="flex justify-between text-muted-foreground">KDV <span>{formatCurrency(totals.tax)}</span></p>
          <p className="flex flex-wrap justify-between gap-1 border-t pt-3 font-medium">Genel toplam <span>{formatCurrency(totals.total)}</span></p>
        </div>
        {purchase.note && <p className="wrap-anywhere whitespace-pre-wrap border-t pt-3 text-muted-foreground">{purchase.note}</p>}
      </SectionCard>
    </div>
  </>
}

function OrderLines({ purchase }: { purchase: PurchaseOrder }) {
  const { isManager } = useAuth()
  const { receivePurchaseOrder, cancelPurchaseOrder, products } = useErpCollections()
  const catalog = useCatalog(products)
  const [values, setValues] = useState<Record<string, string>>({})
  const [receiving, setReceiving] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const pending = useRef(false)
  const canReceive = isManager && openOrder(purchase)
  const rows = purchase.lines.map(line => {
    const previous = line.receivedQty ?? (purchase.status === 'received' ? line.qty : 0)
    const input = previous < line.qty && line.id && values[line.id] != null ? values[line.id] : String(previous).replace('.', ',')
    const amount = parseDecimal(input, 3)
    const error = !Number.isFinite(amount) ? 'En fazla üç ondalık basamak girin.'
      : amount < previous ? 'Toplam teslim miktarı azaltılamaz.'
      : amount > line.qty ? 'Teslim miktarı siparişi aşamaz.' : ''
    return { line, previous, input, amount, error }
  })
  const canCancel = canReceive && purchase.status !== 'partial' && rows.every(row => row.previous === 0)
  const complete = rows.filter(row => row.previous === row.line.qty).length
  const changed = rows.flatMap(({ line, amount, previous }) =>
    line.id && amount > previous ? [{ lineId: line.id, receivedQty: amount }] : [])
  const valid = changed.length > 0 && rows.every(row => !row.error)

  function fillRemaining() {
    setValues(Object.fromEntries(rows.flatMap(({ line }) => line.id ? [[line.id, String(line.qty).replace('.', ',')]] : [])))
  }

  async function cancel() {
    if (!canCancel || pending.current) return
    pending.current = true
    setCancelling(true)
    try {
      const result = await cancelPurchaseOrder(purchase.id)
      if (result?.status !== 'cancelled') throw new Error('İptal doğrulanamadı. Siparişi yenileyin.')
      toast.success('Sipariş iptal edildi.')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Sipariş iptal edilemedi.')
    } finally {
      pending.current = false
      setCancelling(false)
      setConfirmCancel(false)
    }
  }

  async function receive() {
    if (!canReceive || pending.current || !valid) return
    pending.current = true
    setReceiving(true)
    try {
      const updated = await receivePurchaseOrder(purchase.id, changed)
      const saved = new Map(updated?.lines.map(line => [line.id, line.receivedQty ?? 0]))
      if (!updated || changed.some(change => (saved.get(change.lineId) ?? 0) < change.receivedQty)) {
        toast.warning('Teslim bilgisi doğrulanamadı. Tekrar kaydetmeden önce siparişi yenileyin.')
        return
      }
      setValues({})
      toast.success(updated.status === 'received' ? 'Siparişin tamamı teslim alındı.' : 'Kısmi teslim kaydedildi.')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Teslim kaydedilemedi.')
    } finally {
      pending.current = false
      setReceiving(false)
    }
  }

  return <SectionCard title="Sipariş kalemleri" description={complete + ' / ' + rows.length + ' kalem tamamlandı'}
    contentClassName="space-y-3">
    {canReceive && <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="min-w-44 flex-1 text-muted-foreground">Önceki teslimler dahil toplam miktarı girin.</p>
      <Button variant="outline" disabled={receiving} onClick={fillRemaining}>Kalanları doldur</Button>
    </div>}
    {rows.map(({ line, previous, input, amount, error }, index) => {
      const product = line.productId ? catalog.get(line.productId) : undefined
      const lineId = line.id
      const field = 'received-' + index
      return <article key={line.id ?? index} className="flex flex-wrap items-start justify-between gap-4 rounded-lg border p-4 text-sm">
        <div className="min-w-40 flex-1">
          <p className="wrap-anywhere font-medium">{line.product}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {line.productId ? product?.sku || line.productId : 'Stok takibi yok'} · {formatNumber(line.qty)} × {formatCurrency(line.unitPrice)} · %{formatNumber(line.taxRate)} KDV
          </p>
          <p className="mt-2 text-xs tabular-nums">
            Teslim alınan {formatNumber(previous)} / {formatNumber(line.qty)}
            {previous < line.qty && openOrder(purchase) && ' · Kalan ' + formatNumber(line.qty - previous)}
          </p>
        </div>
        <span className="font-medium tabular-nums">{formatCurrency(purchaseTotals([line]).total)}</span>
        {canReceive && previous < line.qty && lineId && <div className="flex w-full flex-wrap items-center gap-2">
          <label htmlFor={field} className="text-sm font-medium">Toplam teslim alınan</label>
          <Input id={field} inputMode="decimal" className="w-28" autoComplete="off" value={input}
            aria-invalid={!!error} aria-describedby={error ? field + '-error' : undefined}
            disabled={receiving} onChange={event => {
              const value = event.target.value
              setValues(current => ({ ...current, [lineId]: value }))
            }} />
          {error ? <span id={field + '-error'} role="alert" className="text-xs text-destructive">{error}</span>
            : amount > previous && <span className="text-xs text-primary">Bu teslimde +{formatNumber(amount - previous)}</span>}
        </div>}
      </article>
    })}
    {canReceive && <div className="flex flex-wrap items-center justify-end gap-2">
      {canCancel && <Button variant="ghost" className="mr-auto text-destructive" disabled={receiving || cancelling}
        onClick={() => setConfirmCancel(true)}>Siparişi iptal et</Button>}
      {Object.keys(values).length > 0 && <Button variant="ghost" disabled={receiving} onClick={() => setValues({})}>Geri al</Button>}
      <Button disabled={receiving || !valid} onClick={() => void receive()}>{receiving ? 'Kaydediliyor…' : 'Teslimi kaydet'}</Button>
    </div>}
    <Dialog open={canCancel && confirmCancel} onOpenChange={open => { if (!pending.current) setConfirmCancel(open) }}>
      <DialogContent showCloseButton={!cancelling}>
        <DialogHeader>
          <DialogTitle>Sipariş iptal edilsin mi?</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {purchase.id} · {purchase.supplier} · {formatCurrency(purchaseTotals(purchase.lines).total)}.
            Bu siparişe artık teslimat kaydedilemez. İptal geri alınamaz.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={cancelling} onClick={() => setConfirmCancel(false)}>Vazgeç</Button>
          <Button variant="destructive" disabled={cancelling} onClick={() => void cancel()}>
            {cancelling ? 'İptal ediliyor…' : 'İptali onayla'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </SectionCard>
}
