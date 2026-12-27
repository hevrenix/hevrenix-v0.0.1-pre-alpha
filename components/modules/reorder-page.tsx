'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api/client'
import type { Suggestion } from '@/lib/reorder'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'
import { DocumentEditor } from './document-editor'
import { searchText } from './product-filter'

const size = 25
type Report = { from: string; today: string; suggestions: Suggestion[] }

export function ReorderPage() {
  const [days, setDays] = useState(30)
  const [horizon, setHorizon] = useState(14)
  const [query, setQuery] = useState('')
  const [covered, setCovered] = useState(false)
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<string[]>([])
  const [draft, setDraft] = useState<Suggestion[]>()
  const [warning, setWarning] = useState('')
  const report = useQuery({
    queryKey: ['purchase-suggestions', days, horizon],
    queryFn: ({ signal }) => api.get<Report>('/purchase-orders/suggestions?days=' + days + '&horizon=' + horizon, signal),
    enabled: !draft,
  })
  if (draft) return <DocumentEditor kind="purchase" plan={draft} close={() => setDraft(undefined)} />

  const rows = report.data?.suggestions ?? []
  const needed = rows.filter(r => r.quantity > 0)
  const picked = needed.filter(r => selected.includes(r.id))
  const terms = searchText(query).split(/\s+/)
  const matches = rows.filter(r => {
    if ((r.quantity === 0) !== covered) return false
    const text = searchText([r.name,r.sku,r.codes,r.shelf].join(' '))
    return terms.every(t => text.includes(t))
  })
  const index = Math.min(page, Math.max(0, Math.ceil(matches.length / size) - 1))
  const cost = (r: Suggestion) => Math.round(r.quantity * r.cost * 100) / 100
  function reset() {
    setPage(0)
    setSelected([])
    setWarning('')
  }
  async function prepare() {
    const fresh = await report.refetch()
    if (fresh.isError || !fresh.data) return
    const lines = fresh.data.suggestions.filter(r => selected.includes(r.id) && r.quantity > 0)
    if (JSON.stringify(lines) !== JSON.stringify(picked)) {
      setSelected(lines.map(r => r.id))
      setWarning('Veriler değişti. Güncellenen seçimi kontrol edip tekrar deneyin.')
      return
    }
    setDraft(lines)
  }
  return <div className="space-y-5">
    <PageHeader title="Satın alma önerileri" description="Tüm depolar · Net satış ve bekleyen teslimatlar">
      <Button variant="outline" render={<Link href="/satin-alma">Siparişler</Link>} />
      <Button disabled={report.isFetching} onClick={() => report.refetch()}>Yenile</Button>
    </PageHeader>
    <div className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-4">
        {([['Satış dönemi',days,setDays,[7,30,60,90]],['Hedef stok',horizon,setHorizon,[7,14,30,45,60]]] as const)
          .map(([label,value,change,options]) => <label key={label}>{label}
            <select className="ml-2 rounded-md border bg-background p-2" disabled={report.isFetching} value={value}
              onChange={e => { reset(); change(Number(e.target.value)) }}>
              {options.map(n => <option key={n} value={n}>{n} gün</option>)}
            </select>
          </label>)}
        {report.data && <span>{formatDate(report.data.from)} – {formatDate(report.data.today)}</span>}
      </div>
      <p className="text-muted-foreground">Hedef, minimum stok ile günlük net satışın {horizon} günlük karşılığından büyük olanıdır.
        Mevcut stok ve gecikenler dahil teslim alınmamış siparişler hedeften düşülür.</p>
    </div>
    {report.isError ? <p role="alert">Öneriler yüklenemedi. Yenile ile tekrar deneyin.</p> : !report.data ? <p>Hesaplanıyor…</p> : <>
      <div className="flex flex-wrap gap-2">
        {['Sipariş gerekli (' + needed.length + ')','Siparişle karşılanan (' + (rows.length-needed.length) + ')'].map((label,i) =>
          <Button key={i} variant={covered === !!i ? 'default' : 'outline'} onClick={() => {setPage(0); setCovered(!!i)}}>{label}</Button>)}
        <Input className="max-w-xs" aria-label="Parça ara" placeholder="Parça, SKU, OEM, barkod veya raf" value={query}
          onChange={e => {setQuery(e.target.value); setPage(0)}} />
      </div>
      {warning && <p role="alert">{warning}</p>}
      {picked.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted p-3 text-sm">
        <strong>{picked.length} kalem · {formatCurrency(picked.reduce((sum,r) => sum + cost(r),0))}</strong>
        Tahmini tutar, KDV hariç
        {picked.some(r => !r.cost) && <span>Fiyatı eksik kalemler tutara dahil değil.</span>}
        <Button variant="outline" disabled={report.isFetching} onClick={reset}>Seçimi temizle</Button>
        <Button disabled={report.isFetching} onClick={prepare}>Sipariş hazırla</Button>
      </div>}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full whitespace-nowrap text-right text-sm [&_td]:p-3 [&_th]:p-3">
          <thead className="bg-muted"><tr><th className="text-left">Parça</th><th>Net satış</th><th>Stok</th>
            <th>Beklenen</th><th>Hedef</th><th>Öneri</th><th>KDV hariç</th></tr></thead>
          <tbody>{matches.slice(index*size,(index+1)*size).map(r => <tr key={r.id} className="border-t">
            <td className="text-left"><label className="flex items-center gap-3">
              {!covered && <input type="checkbox" aria-label={r.sku + ' seç'} checked={selected.includes(r.id)}
                disabled={report.isFetching || (picked.length >= 500 && !selected.includes(r.id))}
                onChange={e => setSelected(e.target.checked ? [...selected,r.id] : selected.filter(id => id !== r.id))} />}
              <span>{r.name}<small className="block text-muted-foreground">{r.sku} · {r.unit} {r.shelf}</small></span></label></td>
            <td>{formatNumber(r.sold)}<small className="block">{formatNumber(r.sold/days)} / gün</small></td>
            <td>{formatNumber(r.stock)}{r.coverage !== null && <small className="block">{r.coverage} gün</small>}</td>
            <td>{formatNumber(r.incoming)}{r.late && <small className="block text-destructive">Gecikme var</small>}</td>
            <td>{formatNumber(r.target)}<small className="block">Min. {r.minimum}</small></td>
            <td className="font-bold">{formatNumber(r.quantity)}</td>
            <td>{covered ? '—' : r.cost ? formatCurrency(cost(r)) : 'Fiyat eksik'}</td>
          </tr>)}</tbody>
        </table>
        {!matches.length && <p className="p-6 text-center text-muted-foreground">Bu görünümde parça yok.</p>}
      </div>
      {matches.length > size && <div className="flex items-center gap-3">
        <Button disabled={!index} onClick={() => setPage(index-1)}>Önceki</Button>
        {index+1} / {Math.ceil(matches.length/size)}
        <Button disabled={(index+1)*size >= matches.length} onClick={() => setPage(index+1)}>Sonraki</Button>
      </div>}
    </>}
  </div>
}
