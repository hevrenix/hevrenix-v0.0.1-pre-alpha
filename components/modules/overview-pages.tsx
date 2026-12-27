'use client'

import { useAuth } from '@/hooks/use-auth'
import { useListFilter } from '@/hooks/use-list-filter'
import { parseDecimal } from './form-number'
import { dueWindow, istanbulDate, needsStock } from '@/lib/data/follow-up'
import { useProducts } from '@/hooks/queries/use-products'
import { BarcodeStock } from './barcode-stock'
import { operatingReport } from '@/lib/data/financial-report'
import { ExcelExport } from './excel-actions'
import Link from 'next/link'
import { useMemo, useRef, useState } from 'react'
import {
  CalendarDays,
  CircleAlert,
  PackageOpen,
  Plus,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  FileText,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from 'recharts'
import { InvoiceCharts } from '@/components/dashboard/invoice-charts'
import { useInvoices } from '@/hooks/queries/use-invoices'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useErpCollections } from '@/hooks/use-erp-store'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { movementMeta, type Warehouse } from '@/lib/data/inventory'
import { getStockStatus, productStatusMeta } from '@/lib/data/products'
import { invoiceStatusMeta, collected, outstanding, saleValue } from '@/lib/data/invoices'
import { quotationStatusMeta, quotationTotals } from '@/lib/data/quotations'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'
import { toast } from 'sonner'

function normalize(value: string) {
  return value
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

function parseIsoDate(value: string) {
  return new Date(`${value}T00:00:00`)
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function getReferenceDate(values: string[]) {
  const sorted = values.filter(Boolean).sort((a, b) => a.localeCompare(b))
  return sorted.length ? parseIsoDate(sorted[sorted.length - 1]) : new Date()
}

function isWithinPeriod(value: string, period: 'month' | 'quarter' | 'year' | 'all', referenceDate: Date) {
  if (period === 'all') {
    return true
  }

  const date = parseIsoDate(value)
  const end = startOfDay(referenceDate)
  const start = new Date(end)

  if (period === 'month') {
    start.setMonth(start.getMonth() - 1)
  } else if (period === 'quarter') {
    start.setMonth(start.getMonth() - 3)
  } else {
    start.setFullYear(start.getFullYear() - 1)
  }

  return date >= start && date <= end
}

export function DashboardPageClient() {
  const { isManager } = useAuth()
  const { financeAccounts } = useErpCollections()
  const { data: products = [], isLoading: loadingProducts, isError: productError, refetch: retryProducts } = useProducts()
  const { data: invoices = [], isLoading, isError, refetch } = useInvoices()

  const recentInvoices = [...invoices].sort((a, b) => b.issueDate.localeCompare(a.issueDate)).slice(0, 5)
  const overdue = invoices.filter((item) => item.status === 'overdue')
  const upcoming = invoices.filter(dueWindow(istanbulDate()))
  const lowStock = products.filter(needsStock)
    .sort((a, b) => a.stock - b.stock)
  const totalPaid = invoices
    .reduce((sum, invoice) => sum + collected(invoice), 0)
  const openInvoices = invoices
    .filter((invoice) => invoice.status === 'sent' || invoice.status === 'overdue')
    .reduce((sum, invoice) => sum + outstanding(invoice), 0)
  const stockValue = products.reduce(
    (sum, product) => sum + product.stock * product.costPrice,
    0,
  )
  const cashPosition = financeAccounts.reduce((sum, account) => {
    return account.active && account.currency === 'TRY' ? sum + account.balance : sum
  }, 0)

  return (
    <>
      <PageHeader title="Genel Bakış">
        <Button variant="ghost" render={<Link href="/raporlar">Raporlar</Link>} />
        <Button variant="outline" render={<Link href="/teklifler/yeni">Yeni Teklif</Link>} />
        {isManager && <Button render={<Link href="/faturalar/yeni">Yeni Fatura</Link>} />}
      </PageHeader>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border ring-1 ring-border xl:grid-cols-4">
        {[
          { label: 'Toplam tahsilat', value: totalPaid, href: '/faturalar?durum=paid' },
          { label: 'Açık faturalar', value: openInvoices, href: '/faturalar?durum=open' },
          { label: 'Stok değeri', value: stockValue, href: '/stok' },
          { label: 'Nakit bakiye (TL)', value: cashPosition, href: '/kasa-banka' },
        ].map(({ label, value, href }) => (
          <div key={label} className="relative min-w-0 bg-card p-3 hover:bg-accent sm:p-5">
            <dt className="text-xs font-medium text-muted-foreground sm:text-sm">
              <Link href={href} className="after:absolute after:inset-0">{label}</Link>
            </dt>
            <dd className="mt-1 text-base font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-xl 2xl:text-2xl">
              {(href.startsWith('/faturalar') && (isLoading || isError)) || (href === '/stok' && (loadingProducts || productError)) ? '—' : formatCurrency(value)}
            </dd>
          </div>
        ))}
      </dl>

      <nav aria-label="Günlük takip" className="grid divide-y rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {[
          { title: 'Vadesi geçen', icon: CircleAlert, href: '/faturalar?durum=overdue', count: overdue.length,
            detail: formatCurrency(overdue.reduce((sum, row) => sum + outstanding(row), 0)), tone: 'bg-destructive/10 text-destructive' },
          { title: 'Vadesi yaklaşan · 7 gün', icon: CalendarDays, href: '/faturalar?durum=week', count: upcoming.length,
            detail: formatCurrency(upcoming.reduce((sum, row) => sum + outstanding(row), 0)), tone: 'bg-primary/10 text-primary' },
          { title: 'Kritik stok', icon: PackageOpen, href: '/stok?filtre=restock', count: lowStock.length,
            detail: lowStock.filter((row) => row.stock <= 0).length + ' tükenen', tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
        ].map(({ title, icon: Icon, href, count, detail, tone }) => {
          const stock = href.startsWith('/stok')
          const loading = stock ? loadingProducts : isLoading
          const failed = stock ? productError : isError
          return (
            <Link key={href} href={href} className="flex min-w-0 items-center gap-3 p-4 hover:bg-muted/60">
              <span className={'grid size-9 shrink-0 place-items-center rounded-lg ' + (count ? tone : 'bg-muted text-muted-foreground')}><Icon className="size-4" /></span>
              <div>
                <p className="text-sm font-medium">{title}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {failed ? 'Veri alınamadı' : loading ? 'Yükleniyor…' : count + (stock ? ' ürün' : ' fatura') + (count ? ' · ' + detail : '')}
                </p>
              </div>
              <ArrowUpRight className="ml-auto size-4 shrink-0 text-muted-foreground" />
            </Link>
          )
        })}
      </nav>

      {isError ? (
        <div role="alert">Faturalar yüklenemedi. <Button variant="outline" onClick={() => void refetch()}>Tekrar dene</Button></div>
      ) : isLoading ? (
        <div role="status" className="grid h-64 place-items-center rounded-xl bg-muted">Grafikler yükleniyor…</div>
      ) : <InvoiceCharts invoices={invoices} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle>Son Faturalar</CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="sm"
                render={
                  <Link href="/faturalar">
                    Tümü
                    <ArrowUpRight />
                  </Link>
                }
              />
            </CardAction>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Fatura</TableHead>
                  <TableHead className="hidden sm:table-cell">Müşteri</TableHead>
                  <TableHead className="hidden md:table-cell">Tarih</TableHead>
                  <TableHead className="text-right">Tutar</TableHead>
                  <TableHead className="pr-4 text-right">Durum</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!recentInvoices.length && (
                  <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">{isLoading ? 'Yükleniyor…' : isError ? 'Veri alınamadı.' : 'Henüz fatura yok.'}</TableCell></TableRow>
                )}
                {recentInvoices.map((invoice) => {
                  const total = saleValue(invoice)
                  const meta = invoiceStatusMeta[invoice.status]

                  return (
                    <TableRow key={invoice.id}>
                      <TableCell className="pl-4 font-medium">
                        <Link
                          href={`/faturalar/${invoice.id}`}
                          className="hover:underline"
                        >
                          {invoice.id}
                        </Link>
                        <span className="block max-w-28 truncate text-xs text-muted-foreground sm:hidden">{invoice.customer}</span>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {invoice.customer}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">
                        {formatDate(invoice.issueDate)}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatCurrency(total)}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Badge variant={meta.variant}>{meta.label}</Badge>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Kritik stoklar <span className="ml-1 text-muted-foreground">{loadingProducts || productError ? '—' : lowStock.length}</span></CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="sm"
                render={
                  <Link href="/stok?filtre=restock">
                    Tümü
                    <ArrowUpRight />
                  </Link>
                }
              />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {productError ? <Button variant="outline" onClick={() => void retryProducts()}>Tekrar dene</Button> : loadingProducts ? <p>Yükleniyor…</p> : !lowStock.length && <p className="text-sm text-muted-foreground">Kritik seviyede ürün yok.</p>}
            {lowStock.slice(0, 5).map((product) => {
              const status = getStockStatus(product)

              return (
                <Link
                  key={product.id}
                  href={`/urunler/${product.id}`}
                  className="flex items-center justify-between gap-3 py-3 transition-colors first:pt-0 hover:text-primary"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{product.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {product.sku} - {product.stock} {product.unit}
                    </p>
                  </div>
                  <Badge variant={status.variant}>{status.label}</Badge>
                </Link>
              )
            })}
          </CardContent>
        </Card>
      </div>
    </>
  )
}

function WarehouseUsage({ warehouse }: { warehouse: Warehouse }) {
  const { quantities, capacity } = warehouse
  const single = quantities.length === 1 ? quantities[0] : undefined
  const usage = capacity > 0 && single?.unit ? Math.round(single.quantity * 100 / capacity) : null
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
      <span className="text-muted-foreground">Mevcut stok</span>
      {usage !== null && <span className="font-medium">%{usage}</span>}
    </div>
    {quantities.length ? <div className="flex flex-wrap gap-2 text-sm tabular-nums">
      {quantities.map(({ unit, quantity }) => (
        <span className="rounded-md bg-muted px-2 py-1" key={unit}>{formatNumber(quantity)} {unit || 'birimsiz'}</span>
      ))}
    </div> : <p className="text-sm">Stok yok</p>}
    {quantities.length > 1 ? <p className="text-xs text-muted-foreground">Farklı birimler ayrı gösterilir.</p>
      : !capacity && <p className="text-xs text-muted-foreground">Kapasite belirtilmedi</p>}
    {usage !== null && <div className="h-2 rounded-full bg-muted">
      <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, usage))}%` }} />
    </div>}
  </div>
}

function NewWarehouseDialog({ warehouses, createWarehouse }: {
  warehouses: Warehouse[]
  createWarehouse: (name: string) => Promise<{ id: string }>
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)

  async function save() {
    if (pending.current) return
    const trimmed = name.trim()
    if (trimmed.length < 2) {
      setError('Depo adı en az iki karakter olmalı.')
      return
    }
    if (warehouses.some(item => item.name.trim().localeCompare(trimmed, 'tr-TR', { sensitivity: 'accent' }) === 0)) {
      setError('Bu adda aktif bir depo var. Farklı bir ad girin.')
      return
    }
    pending.current = true
    setSaving(true)
    setError('')
    try {
      await createWarehouse(trimmed)
      setOpen(false)
      toast.success('Depo oluşturuldu.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Depo oluşturulamadı. Tekrar deneyin.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (pending.current) return
    if (next) {
      setName('')
      setError('')
    }
    setOpen(next)
  }}>
    <DialogTrigger render={<Button variant="outline" />}>
      <Plus data-icon="inline-start" />Yeni depo
    </DialogTrigger>
    <DialogContent showCloseButton={!saving}>
      <DialogHeader>
        <DialogTitle>Yeni depo</DialogTitle>
        <DialogDescription>Bu depoyu sipariş teslimlerinde ve stok işlemlerinde seçebilirsiniz.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save() }}>
        <Field>
          <FieldLabel htmlFor="warehouse-name">Depo adı</FieldLabel>
          <Input id="warehouse-name" autoFocus required maxLength={255} autoComplete="off"
            placeholder="Örn. Kadıköy şubesi" disabled={saving} value={name}
            aria-invalid={!!error} aria-describedby={error ? 'warehouse-error' : undefined}
            onChange={event => { setName(event.target.value); setError('') }} />
          {error && <p id="warehouse-error" role="alert" className="text-sm text-destructive">{error}</p>}
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Vazgeç</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Depoyu kaydet'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

const stockOptions = [
  ['all', 'Tümü'], ['restock', 'Kritik stok'], ['critical', 'Stok yok'],
  ['low', 'Düşük stok'], ['healthy', 'Yeterli'],
] as const

export function StockPageClient() {
  const { isManager } = useAuth()
  const { addStockMovement, createWarehouse, products, stockMovements, warehouses, hydrated, collectionErrors, refreshInventory } = useErpCollections()
  const activeWarehouses = warehouses.filter(warehouse => warehouse.status === 'active')
  const warehouseError = collectionErrors.warehouses
  const usageError = warehouseError || collectionErrors.stockMovements
  const [query, setQuery] = useState('')
  const [stockTab, setStockTab] = useListFilter('filtre', ['critical', 'low', 'healthy', 'restock'], 'all')
  const { isLoading, isError, refetch } = useProducts()
  const [visible, setVisible] = useState(12)
  const [movementTab, setMovementTab] = useState('all')
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferring, setTransferring] = useState(false)
  const [transferForm, setTransferForm] = useState({
    productId: '',
    fromWarehouse: '',
    toWarehouse: '',
    qty: '0',
    note: '',
  })

  const normalizedQuery = normalize(query)
  const activeProducts = products.filter((product) => product.status === 'active')
  const criticalProducts = activeProducts.filter(product => product.stock <= 0)

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      const matchesQuery =
        !normalizedQuery ||
        normalize(
          [
            product.id,
            product.name,
            product.sku,
            product.brand,
            product.category,
          ].join(' '),
        ).includes(normalizedQuery)

      if (!matchesQuery) {
        return false
      }

      if (stockTab === 'restock') return needsStock(product)
      if (stockTab === 'critical') {
        return product.stock <= 0
      }

      if (stockTab === 'low') {
        return product.stock > 0 && product.stock <= product.reorderPoint
      }

      if (stockTab === 'healthy') {
        return product.stock > product.reorderPoint
      }

      return true
    })
  }, [normalizedQuery, products, stockTab])

  const filteredMovements = useMemo(() => {
    return stockMovements.filter((movement) => {
      const matchesQuery =
        !normalizedQuery ||
        normalize(
          [
            movement.id,
            movement.product,
            movement.sku,
            movement.relatedDoc ?? '',
            movement.warehouse,
          ].join(' '),
        ).includes(normalizedQuery)

      if (!matchesQuery) {
        return false
      }

      return movementTab === 'all' ? true : movement.type === movementTab
    })
  }, [movementTab, normalizedQuery, stockMovements])

  if (isLoading) return <p role="status">Stoklar yükleniyor…</p>
  if (isError) return <div role="alert">Stoklar yüklenemedi. <Button variant="outline" onClick={() => void refetch()}>Tekrar dene</Button></div>

  return (
    <>
      <PageHeader
        title="Stok"
        description="Depo doluluğu, ürün miktarları ve stok hareketleri."
      >
        {isManager && <Button variant="outline" render={<Link href="/stok/uretim">Üretim</Link>} />}
        {isManager && hydrated && !warehouseError && (
          <>
            <NewWarehouseDialog warehouses={activeWarehouses} createWarehouse={createWarehouse} />
            <Button variant="outline" disabled={activeWarehouses.length < 2} onClick={() => setTransferOpen(true)}>
              <ArrowLeftRight data-icon="inline-start" />
              Depo transferi
            </Button>
            <BarcodeStock warehouses={activeWarehouses} />
          </>
        )}
      </PageHeader>

      {usageError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        {warehouseError ? 'Depolar yüklenemedi.' : 'Stok hareketleri güncellenemedi. Depo doluluğu gösterilemiyor.'}
        <Button variant="outline" onClick={() => void refreshInventory()}>Tekrar dene</Button>
      </div> : !hydrated ? <p role="status">Depolar yükleniyor…</p>
        : isManager && activeWarehouses.length < 2 && <p className="text-sm text-muted-foreground">
          {activeWarehouses.length ? 'Transfer için ikinci bir aktif depo gerekli.' : 'Stok ve teslim işlemlerine başlamak için ilk deponuzu ekleyin.'}
        </p>}

      <MetricGrid
        items={[
          { label: 'Aktif depo', value: hydrated && !warehouseError ? formatNumber(activeWarehouses.length) : '—' },
          { label: 'Aktif ürün', value: formatNumber(activeProducts.length) },
          {
            label: 'Stok yok',
            value: formatNumber(criticalProducts.length),
            badge: 'Acil',
            badgeVariant: 'destructive',
          },
          {
            label: 'Stoklu ürün',
            value: formatNumber(activeProducts.length - criticalProducts.length),
          },
        ]}
      />

      <SectionCard
        title="Stok kartları"
        description="Ürün miktarları ve yeniden sipariş eşikleri"
        contentClassName="min-w-0"
      >
        <Tabs value={stockTab} onValueChange={setStockTab}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pb-1">
            <SearchInput value={query} onChange={setQuery} placeholder="Ürün, SKU veya marka ara…"
              ariaLabel="Stokta ara" inputClassName="h-10 sm:h-9" className="min-w-0 sm:max-w-xs" />
            <select aria-label="Stok durumu" value={stockTab} onChange={event => setStockTab(event.target.value)}
              className="h-10 w-full rounded-lg border bg-card px-3 text-sm sm:hidden">
              {stockOptions.map(([value, label]) => <option key={value} value={value}>{value === 'all' ? 'Tüm stok durumları' : label}</option>)}
            </select>
            <TabsList className="hidden max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto sm:flex">
              {stockOptions.map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
            </TabsList>
          </div>
          <TabsContent value={stockTab} className="min-w-0 space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filteredProducts.slice(0, visible).map((product) => {
                const stockMeta = getStockStatus(product)
                const statusMeta = productStatusMeta[product.status]

                return (
                  <Link
                    key={product.id}
                    href={`/urunler/${product.id}`}
                    className="min-w-0 wrap-anywhere rounded-lg border p-4 transition-colors hover:bg-muted/50"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {product.name}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {[product.sku, product.brand].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <Badge variant={stockMeta.variant}>{stockMeta.label}</Badge>
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-lg border p-3">
                        <p className="text-xs text-muted-foreground">Mevcut</p>
                        <p className="mt-1 font-medium">
                          {product.stock} {product.unit}
                        </p>
                      </div>
                      <div className="rounded-lg border p-3">
                        <p className="text-xs text-muted-foreground">Eşik</p>
                        <p className="mt-1 font-medium">
                          {product.reorderPoint} {product.unit}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                      <span>{product.category}</span>
                      <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                    </div>
                  </Link>
                )
              })}
            </div>
            {!filteredProducts.length && <p className="py-5 text-center text-muted-foreground">Bu filtreye uygun ürün yok.</p>}
            {filteredProducts.length > visible && (
              <Button variant="outline" className="w-full" onClick={() => setVisible(visible + 12)}>
                Daha fazla göster ({filteredProducts.length - visible} ürün kaldı)
              </Button>
            )}
          </TabsContent>
        </Tabs>
      </SectionCard>

      {!usageError && activeWarehouses.length > 0 && <div className="grid gap-4 xl:grid-cols-3">
        {activeWarehouses.map((warehouse) => (
            <SectionCard
              key={warehouse.id}
              title={warehouse.name}
              description={warehouse.location}
              className="min-w-0 wrap-anywhere"
              contentClassName="space-y-3"
            >
              {warehouse.manager && <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">Sorumlu</span>
                <span className="font-medium">{warehouse.manager}</span>
              </div>}
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Stok kalemi</span>
                <span className="font-medium">{formatNumber(warehouse.itemCount)}</span>
              </div>
              <WarehouseUsage warehouse={warehouse} />
            </SectionCard>
        ))}
      </div>}

      <SectionCard
        title="Stok hareketleri"
        description="Giriş, çıkış, transfer ve düzeltme kayıtları"
        contentClassName="space-y-4 px-0"
      >
        <div className="px-6">
          <Tabs value={movementTab} onValueChange={setMovementTab}>
            <TabsList className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
              <TabsTrigger value="all">Tümü</TabsTrigger>
              <TabsTrigger value="in">Giriş</TabsTrigger>
              <TabsTrigger value="out">Çıkış</TabsTrigger>
              <TabsTrigger value="transfer">Transfer</TabsTrigger>
              <TabsTrigger value="adjustment">Düzeltme</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Hareket</TableHead>
              <TableHead>Ürün</TableHead>
              <TableHead>Depo</TableHead>
              <TableHead>Tarih</TableHead>
              <TableHead>Miktar</TableHead>
              <TableHead>Referans</TableHead>
              <TableHead className="pr-4 text-right">Tip</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredMovements.map((movement) => {
              const meta = movementMeta[movement.type]
              return (
                <TableRow key={movement.id} id={movement.id} className="scroll-mt-24">
                  <TableCell className="pl-4 font-medium">{movement.id}</TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span>{movement.product}</span>
                      <span className="text-xs text-muted-foreground">
                        {movement.sku}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {movement.warehouse}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(movement.date)}
                  </TableCell>
                  <TableCell className="font-medium">
                    {movement.qty}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {movement.relatedDoc ?? movement.note}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </SectionCard>

      <Dialog open={isManager && transferOpen} onOpenChange={(open) => { if (!transferring) setTransferOpen(open) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Depo transferi</DialogTitle>
            <DialogDescription>
              Ürünü, kaynak depoyu ve hedef depoyu seçin.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-4" disabled={transferring}>
            <Field>
              <FieldLabel htmlFor="transfer-product">Ürün</FieldLabel>
              <Select
                value={transferForm.productId}
                onValueChange={(value) =>
                  setTransferForm((current) => ({ ...current, productId: value ?? '' }))
                }
              >
                <SelectTrigger id="transfer-product" className="w-full">
                  <SelectValue>{products.find(item => item.id === transferForm.productId)?.name ?? 'Ürün seçin'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {products.map((product) => (
                    <SelectItem key={product.id} value={product.id}>
                      {product.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="transfer-source">Kaynak depo</FieldLabel>
                <Select
                  value={transferForm.fromWarehouse}
                  onValueChange={(value) =>
                    setTransferForm((current) => ({ ...current, fromWarehouse: value ?? '',
                      toWarehouse: current.toWarehouse === value ? '' : current.toWarehouse }))
                  }
                >
                  <SelectTrigger id="transfer-source" className="w-full">
                    <SelectValue>{activeWarehouses.find(item => item.id === transferForm.fromWarehouse)?.name ?? 'Depo seçin'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.map((warehouse) => (
                      <SelectItem key={warehouse.id} value={warehouse.id}>
                        {warehouse.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="transfer-destination">Hedef depo</FieldLabel>
                <Select
                  value={transferForm.toWarehouse}
                  onValueChange={(value) =>
                    setTransferForm((current) => ({ ...current, toWarehouse: value ?? '' }))
                  }
                >
                  <SelectTrigger id="transfer-destination" className="w-full">
                    <SelectValue>{activeWarehouses.find(item => item.id === transferForm.toWarehouse)?.name ?? 'Depo seçin'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.filter(item => item.id !== transferForm.fromWarehouse).map((warehouse) => (
                      <SelectItem key={warehouse.id} value={warehouse.id}>
                        {warehouse.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="transfer-quantity">Miktar</FieldLabel>
              <Input
                id="transfer-quantity"
                inputMode="decimal"
                value={transferForm.qty}
                onChange={(event) =>
                  setTransferForm((current) => ({ ...current, qty: event.target.value }))
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="transfer-note">Not</FieldLabel>
              <Input
                id="transfer-note"
                value={transferForm.note}
                onChange={(event) =>
                  setTransferForm((current) => ({ ...current, note: event.target.value }))
                }
              />
            </Field>
          </fieldset>
          <DialogFooter>
            <Button
              disabled={transferring}
              onClick={async () => {
                if (
                  !transferForm.productId ||
                  !activeWarehouses.some(item => item.id === transferForm.fromWarehouse) ||
                  !activeWarehouses.some(item => item.id === transferForm.toWarehouse)
                ) {
                  toast.error('Ürünü ve iki aktif depoyu seçin.')
                  return
                }

                if (transferForm.fromWarehouse === transferForm.toWarehouse) {
                  toast.error('Kaynak ve hedef depo farklı olmalı.')
                  return
                }

                const qty = parseDecimal(transferForm.qty, 3)
                if (!Number.isFinite(qty) || qty <= 0) {
                  toast.error('En fazla üç ondalık basamaklı pozitif bir miktar girin.')
                  return
                }

                setTransferring(true)
                try {
                  const movement = await addStockMovement({
                    productId: transferForm.productId,
                    warehouseId: transferForm.fromWarehouse,
                    destinationWarehouseId: transferForm.toWarehouse,
                    type: 'transfer',
                    qty,
                    note: transferForm.note.trim(),
                  })
                  if (!movement) throw new Error('Ürün bulunamadı.')
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'Transfer kaydedilemedi.')
                  return
                } finally {
                  setTransferring(false)
                }

                toast.success('Transfer kaydedildi')
                setTransferOpen(false)
                setTransferForm({
                  productId: '',
                  fromWarehouse: '',
                  toWarehouse: '',
                  qty: '0',
                  note: '',
                })
              }}
            >
              {transferring ? 'Kaydediliyor…' : 'Transferi kaydet'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function ReportsPageClient() {
  const {isManager:canReviewMargins} = useAuth()
  const { deals, invoices, leads, products, quotations, transactions, warehouses, financeAccounts, error, collectionErrors } = useErpCollections()
  const [reportTab, setReportTab] = useState('summary')
  const [period, setPeriod] = useState<'month' | 'quarter' | 'year' | 'all'>('quarter')

  const referenceDate = useMemo(
    () =>
      getReferenceDate([
        ...invoices.map((item) => item.issueDate),
        ...quotations.map((item) => item.date),
        ...transactions.map((item) => item.date),
        ...leads.map((item) => item.createdAt),
      ]),
    [invoices, leads, quotations, transactions],
  )

  const filteredInvoices = useMemo(
    () =>
      invoices.filter((item) =>
        isWithinPeriod(item.issueDate, period, referenceDate),
      ),
    [invoices, period, referenceDate],
  )
  const filteredQuotations = useMemo(
    () =>
      quotations.filter((item) =>
        isWithinPeriod(item.date, period, referenceDate),
      ),
    [period, quotations, referenceDate],
  )
  const [expenseSelection, setExpenseSelection] = useState<Record<string, boolean>>({})
  const tlAccounts = useMemo(() => new Set(financeAccounts.filter(row => row.currency === 'TRY').map(row => row.id)), [financeAccounts])
  const filteredTransactions = useMemo(
    () =>
      transactions.filter((item) => tlAccounts.has(item.financeAccountId ?? '') &&
        isWithinPeriod(item.date, period, referenceDate),
      ),
    [period, referenceDate, transactions, tlAccounts],
  )
  const filteredLeads = useMemo(
    () =>
      leads.filter((item) =>
        isWithinPeriod(item.createdAt, period, referenceDate),
      ),
    [leads, period, referenceDate],
  )

  const monthlyRevenue = filteredInvoices
    .reduce((sum, item) => sum + collected(item), 0)
  const openReceivables = filteredInvoices
    .filter((item) => item.status === 'sent' || item.status === 'overdue')
    .reduce((sum, item) => sum + outstanding(item), 0)
  const quotationVolume = filteredQuotations.reduce(
    (sum, item) => sum + quotationTotals(item.lines).total,
    0,
  )
  const lowStockProducts = products.filter(
    (item) => item.stock <= item.reorderPoint,
  )

  const topCustomers = useMemo(() => {
    const totals = filteredInvoices.filter(row => !['cancelled','draft'].includes(row.status)).reduce<Record<string, number>>((accumulator, invoice) => {
      const total = saleValue(invoice)
      accumulator[invoice.customer] = (accumulator[invoice.customer] ?? 0) + total
      return accumulator
    }, {})

    return Object.entries(totals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
  }, [filteredInvoices])

  const quotationBreakdown = Object.entries(
    filteredQuotations.reduce<Record<string, number>>((accumulator, quotation) => {
      accumulator[quotation.status] = (accumulator[quotation.status] ?? 0) + 1
      return accumulator
    }, {}),
  )

  const monthlySalesData = useMemo(() => {
    const monthMap = new Map<string, number>()
    for (let index = 5; index >= 0; index -= 1) {
      const date = new Date()
      date.setMonth(date.getMonth() - index)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      monthMap.set(key, 0)
    }

    filteredInvoices.forEach((invoice) => {
      if (invoice.status === 'draft' || invoice.status === 'cancelled') return
      const monthKey = invoice.issueDate.slice(0, 7)
      if (monthMap.has(monthKey)) {
        monthMap.set(
          monthKey,
          (monthMap.get(monthKey) ?? 0) + saleValue(invoice),
        )
      }
    })

    return Array.from(monthMap.entries()).map(([month, total]) => ({
      month: month.slice(5).replace('-', '/'),
      ciro: Number(total.toFixed(2)),
    }))
  }, [filteredInvoices])

  const cashflowData = useMemo(() => {
    const grouped = filteredTransactions.reduce<Record<string, { gelir: number; gider: number }>>(
      (accumulator, transaction) => {
        const key = transaction.date
        accumulator[key] ??= { gelir: 0, gider: 0 }
        if (transaction.type === 'income') {
          accumulator[key].gelir += transaction.amount
        } else {
          accumulator[key].gider += transaction.amount
        }
        return accumulator
      },
      {},
    )

    return Object.entries(grouped)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, totals]) => ({
        date,
        gelir: totals.gelir,
        gider: totals.gider,
      }))
  }, [filteredTransactions])

  const crmFunnelData = useMemo(() => {
    const qualified = filteredLeads.filter((lead) => lead.status === 'qualified').length
    const activeDeals = deals.filter((deal) => !['lost'].includes(deal.stage)).length
    const wonDeals = deals.filter((deal) => deal.stage === 'won').length

    return [
      { stage: 'Lead', count: filteredLeads.length },
      { stage: 'Qualified', count: qualified },
      { stage: 'Deal', count: activeDeals },
      { stage: 'Won', count: wonDeals },
    ]
  }, [deals, filteredLeads])

  const categories = [...new Set(filteredTransactions.filter(row => row.type === 'expense').map(row => row.category || 'Kategorisiz'))]
  const operatingCategories = categories.filter(name => {
    if (Object.hasOwn(expenseSelection, name)) return expenseSelection[name]
    return !['tedarik','mal alımı','mal alimi','stok','transfer','satın alma','satin alma'].includes(name.trim().toLocaleLowerCase('tr-TR'))
  })
  const report = operatingReport(filteredInvoices, products, filteredTransactions, operatingCategories)
  const { income: totalIncome, expense: totalExpense, netCash: netCashPosition } = report
  const results: [string, number][] = [
    ['Satışlar (KDV hariç)', report.sales], ['Maliyeti bilinmeyen satışlar', report.missingSales],
    ['Satılan ürün maliyeti', report.cost], ['Brüt kâr / zarar', report.gross],
    ['Seçili giderler', report.operating], ['Tahmini faaliyet sonucu', report.result],
  ]
  const crmConversionRate = filteredLeads.length
    ? (crmFunnelData[3].count / filteredLeads.length) * 100
    : 0

  const salesChartConfig = {
    ciro: { label: 'Ciro', color: 'var(--chart-1)' },
  } satisfies ChartConfig

  const cashflowChartConfig = {
    gelir: { label: 'Gelir', color: 'var(--chart-2)' },
    gider: { label: 'Gider', color: 'var(--chart-3)' },
  } satisfies ChartConfig

  const crmChartConfig = {
    count: { label: 'Kayit', color: 'var(--chart-4)' },
  } satisfies ChartConfig

  return (
    <>
      <PageHeader
        title="Raporlar"
        description={'Dönem sonu · ' + formatDate(referenceDate.toLocaleDateString('sv-SE'))}
      >
        {canReviewMargins && <Button variant="outline" render={<Link href="/raporlar/satilmayanlar">Satılmayan parçalar</Link>} />}
        {canReviewMargins && <Button variant="outline" render={<Link href="/raporlar/karlilik">Ürün kârlılığı</Link>} />}
        <Select
          value={period}
          onValueChange={(value) =>
            setPeriod(value as 'month' | 'quarter' | 'year' | 'all')
          }
        >
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="month">Son 1 Ay</SelectItem>
            <SelectItem value="quarter">Son 3 Ay</SelectItem>
            <SelectItem value="year">Son 12 Ay</SelectItem>
            <SelectItem value="all">Tüm veriler</SelectItem>
          </SelectContent>
        </Select>
      </PageHeader>

      <MetricGrid
        items={[
          { label: 'Ödenen faturalar', value: formatCurrency(monthlyRevenue) },
          { label: 'Açık tahsilat', value: formatCurrency(openReceivables) },
          { label: 'Teklif Hacmi', value: formatCurrency(quotationVolume) },
          {
            label: 'Stok Riski',
            value: formatNumber(lowStockProducts.length),
            badge: 'Takip',
            badgeVariant: 'warning',
          },
        ]}
      />

      {error && <p role="alert">Bazı veriler yüklenemedi. Rapor eksik olabilir.</p>}
      <Tabs value={reportTab} onValueChange={setReportTab}>
        <TabsList className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
          <TabsTrigger value="summary">Yönetici özeti</TabsTrigger>
          <TabsTrigger value="sales">Satış belgeleri</TabsTrigger>
          <TabsTrigger value="stock">Stok sağlığı</TabsTrigger>
          <TabsTrigger value="profit">Kâr / zarar</TabsTrigger>
          <TabsTrigger value="cashflow">Nakit akışı</TabsTrigger>
          <TabsTrigger value="crm">CRM özeti</TabsTrigger>
        </TabsList>

        <TabsContent value="summary">
          <div className="grid gap-4 xl:grid-cols-3">
            <SectionCard
              title="Aylik Ciro Trendi"
              description="Son 6 ayin satis hacmi"
              className="xl:col-span-3"
            >
              <ChartContainer config={salesChartConfig} className="h-[280px] w-full">
                <AreaChart data={monthlySalesData} margin={{ top: 8, right: 8, left: 8 }}>
                  <defs>
                    <linearGradient id="fillSummaryCiro" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--color-ciro)" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="var(--color-ciro)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} />
                  <YAxis tickLine={false} axisLine={false} width={56} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Area
                    dataKey="ciro"
                    type="monotone"
                    stroke="var(--color-ciro)"
                    fill="url(#fillSummaryCiro)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ChartContainer>
            </SectionCard>
            <SectionCard
              title="Fatura Durum Dagilimi"
              description="Duruma gore belge sayilari"
              contentClassName="space-y-3"
            >
              {Object.entries(
                filteredInvoices.reduce<Record<string, number>>((accumulator, invoice) => {
                  accumulator[invoice.status] = (accumulator[invoice.status] ?? 0) + 1
                  return accumulator
                }, {}),
              ).map(([status, count]) => {
                const meta =
                  invoiceStatusMeta[status as keyof typeof invoiceStatusMeta]

                return (
                  <div
                    key={status}
                    className="flex items-center justify-between rounded-lg border p-3"
                  >
                    <span className="text-sm font-medium">{meta.label}</span>
                    <Badge variant={meta.variant}>{count}</Badge>
                  </div>
                )
              })}
            </SectionCard>

            <SectionCard
              title="En Yuksek Hacimli Musteriler"
              description="Fatura toplamlarina gore ilk 5 hesap"
              contentClassName="space-y-3"
            >
              {topCustomers.map(([customer, total]) => (
                <div
                  key={customer}
                  className="flex items-center justify-between rounded-lg border p-3"
                >
                  <span className="text-sm font-medium">{customer}</span>
                  <span className="text-sm text-muted-foreground">
                    {formatCurrency(total)}
                  </span>
                </div>
              ))}
            </SectionCard>

            <SectionCard
              title="Teklif Durum Ozetleri"
              description="Musteri teklif hattinin dagilimi"
              contentClassName="space-y-3"
            >
              {quotationBreakdown.map(([status, count]) => {
                const meta =
                  quotationStatusMeta[status as keyof typeof quotationStatusMeta]

                return (
                  <div
                    key={status}
                    className="flex items-center justify-between rounded-lg border p-3"
                  >
                    <span className="text-sm font-medium">{meta.label}</span>
                    <Badge variant={meta.variant}>{count}</Badge>
                  </div>
                )
              })}
            </SectionCard>
          </div>
        </TabsContent>

        <TabsContent value="sales">
          <SectionCard
            title="Belge Ozetleri"
            description="Son kayitlar ve finansal durum"
            contentClassName="px-0"
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Tip</TableHead>
                  <TableHead>Belge No</TableHead>
                  <TableHead>Musteri</TableHead>
                  <TableHead>Tarih</TableHead>
                  <TableHead className="text-right">Toplam</TableHead>
                  <TableHead className="pr-4 text-right">Durum</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[
                  ...invoices.slice(0, 4).map((invoice) => ({
                    type: 'Fatura',
                    id: invoice.id,
                    customer: invoice.customer,
                    date: invoice.issueDate,
                    total: saleValue(invoice),
                    meta: invoiceStatusMeta[invoice.status],
                    href: `/faturalar/${invoice.id}`,
                  })),
                  ...quotations.slice(0, 4).map((quotation) => ({
                    type: 'Teklif',
                    id: quotation.id,
                    customer: quotation.customer,
                    date: quotation.date,
                    total: quotationTotals(quotation.lines).total,
                    meta: quotationStatusMeta[quotation.status],
                    href: `/teklifler/${quotation.id}`,
                  })),
                ]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="pl-4">{item.type}</TableCell>
                      <TableCell className="font-medium">
                        <Link href={item.href} className="hover:underline">
                          {item.id}
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {item.customer}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDate(item.date)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatCurrency(item.total)}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Badge variant={item.meta.variant}>{item.meta.label}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </SectionCard>
        </TabsContent>

        <TabsContent value="stock">
          <div className="grid gap-4 xl:grid-cols-3">
            <SectionCard
              title="Stok Riskleri"
              description="Yeniden siparis gerektiren urunler"
              contentClassName="space-y-3"
            >
              {lowStockProducts.slice(0, 6).map((product) => {
                const meta = getStockStatus(product)

                return (
                  <Link
                    key={product.id}
                    href={`/urunler/${product.id}`}
                    className="flex items-center justify-between rounded-lg border p-3 transition-colors hover:bg-muted/50"
                  >
                    <div>
                      <p className="text-sm font-medium">{product.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {product.stock} {product.unit}
                      </p>
                    </div>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </Link>
                )
              })}
            </SectionCard>

            <SectionCard
              title="Depo bazında stok"
              description="Aktif depolarda ölçü birimine göre miktarlar"
              contentClassName="space-y-3"
            >
              {collectionErrors.warehouses || collectionErrors.stockMovements
                ? <p>Depo doluluğu hesaplanamadı.</p> : warehouses.filter(item => item.status === 'active').map(warehouse => (
                <div key={warehouse.id} className="space-y-2 rounded-lg border p-3 text-sm">
                  <span className="wrap-anywhere font-medium">{warehouse.name}</span>
                  <WarehouseUsage warehouse={warehouse} />
                </div>
              ))}
            </SectionCard>

            <SectionCard
              title="Urun Portfoyu"
              description="Katalog durum dagilimi"
              contentClassName="space-y-3"
            >
              {Object.entries(
                products.reduce<Record<string, number>>((accumulator, product) => {
                  accumulator[product.status] = (accumulator[product.status] ?? 0) + 1
                  return accumulator
                }, {}),
              ).map(([status, count]) => {
                const meta = productStatusMeta[status as keyof typeof productStatusMeta]

                return (
                  <div
                    key={status}
                    className="flex items-center justify-between rounded-lg border p-3"
                  >
                    <span className="text-sm font-medium">{meta.label}</span>
                    <Badge variant={meta.variant}>{count}</Badge>
                  </div>
                )
              })}
            </SectionCard>
          </div>
        </TabsContent>
        <TabsContent value="profit">
          <SectionCard title="Tahmini kâr / zarar" description="Fatura tarihine göre KDV hariç satışlar ve güncel ürün maliyetleri. Taslaklar ve iptaller hariç."
            action={<ExcelExport name="finans-raporu" sheets={() => [
              {title:'Tahmini faaliyet sonucu', headers:['Kalem','Tutar (TL)'], rows:results},
              {title:'Nakit akışı', headers:['Tarih','Giriş','Çıkış','Net'], rows:cashflowData.map(row => [row.date,row.gelir,row.gider,row.gelir-row.gider])},
              {title:'Gider seçimi', headers:['Kategori','Dahil'], rows:categories.map(name => [name,operatingCategories.includes(name) ? 'Evet' : 'Hayır'])},
            ]} />}>
            <div className="grid gap-6 lg:grid-cols-2">
              <dl className="divide-y text-sm tabular-nums">
                {results.map(([label, value], i) => (
                  <div key={label} className="flex flex-wrap justify-between gap-2 py-3 last:font-semibold">
                    <dt>{label}</dt><dd className={i === 5 ? value < 0 ? 'text-destructive' : 'text-primary' : ''}>{formatCurrency(value)}</dd>
                  </div>
                ))}
              </dl>
              <div className="space-y-3 rounded-xl bg-muted/50 p-4 text-sm">
                <strong>Faaliyet giderleri</strong>
                <p className="text-xs text-muted-foreground">TL çıkışlarından giderleri seçin. Stok alımını iki kez saymamak için tedarik ve transfer kategorileri varsayılan olarak hariçtir.</p>
                {!categories.length && <p>Bu dönemde TL gideri yok.</p>}
                {categories.map(name => <label key={name} className="flex items-center gap-2">
                  <input type="checkbox" checked={operatingCategories.includes(name)} onChange={event => {
                    const checked = event.target.checked
                    setExpenseSelection(old => ({ ...old, [name]: checked }))
                  }} />{name}
                </label>)}
                {report.missingLines > 0 && <p role="status">{report.missingLines} satırın maliyeti bilinmiyor. Bu satışlar kâr hesabından çıkarıldı.</p>}
                <p className="text-xs text-muted-foreground">Yönetim tahmini. Geçmiş maliyet değişimleri ve vergi karşılıkları hesaplanmaz.</p>
              </div>
            </div>
          </SectionCard>
        </TabsContent>
        <TabsContent value="cashflow" className="space-y-4">
          <MetricGrid
            items={[
              { label: 'Toplam Gelir', value: formatCurrency(totalIncome) },
              { label: 'Toplam Gider', value: formatCurrency(totalExpense) },
              { label: 'Net nakit akışı', value: formatCurrency(netCashPosition) },
            ]}
          />
          <SectionCard
            title="Günlük nakit akışı"
            action={<ExcelExport name="nakit-akisi" sheets={() => [{title:'Nakit akışı',headers:['Tarih','Giriş','Çıkış','Net'],rows:cashflowData.map(row => [row.date,row.gelir,row.gider,row.gelir-row.gider])}]} />}
            description="Seçili dönemdeki TL hesap hareketleri"
          >
            {!cashflowData.length && <p className="text-sm text-muted-foreground">Seçili dönemde TL hareketi bulunamadı.</p>}
            <ChartContainer config={cashflowChartConfig} className="h-[300px] w-full">
              <LineChart data={cashflowData} margin={{ top: 8, right: 8, left: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="date" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={56} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Line
                  dataKey="gelir"
                  type="monotone"
                  stroke="var(--color-gelir)"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  dataKey="gider"
                  type="monotone"
                  stroke="var(--color-gider)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ChartContainer>
          </SectionCard>
        </TabsContent>
        <TabsContent value="crm">
          <MetricGrid
            items={[
              { label: 'Toplam Lead', value: formatNumber(leads.length) },
              { label: 'Toplam Deal', value: formatNumber(deals.length) },
              {
                label: 'Donusum Orani',
                value: `%${crmConversionRate.toFixed(1)}`,
              },
            ]}
          />
          <SectionCard
            title="CRM Hunisi"
            description="Lead'den kazanilan anlasmaya giden akis"
          >
            <ChartContainer config={crmChartConfig} className="h-[300px] w-full">
              <BarChart data={crmFunnelData} margin={{ top: 8, right: 8, left: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="stage" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={48} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar
                  dataKey="count"
                  fill="var(--color-count)"
                  radius={[8, 8, 0, 0]}
                />
              </BarChart>
            </ChartContainer>
          </SectionCard>
        </TabsContent>
      </Tabs>
    </>
  )
}
