'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { factor, quote, standard, totals, type TradeData, type Unit } from '@/lib/trade'
import { Operations, PriceEditor } from './operations'
import { ArrowUpRight, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { refreshTradeStore } from '@/hooks/use-erp-store'
import { useProducts } from '@/hooks/queries/use-products'
import { useCurrentAccounts } from '@/hooks/queries/use-current-accounts'
import { useCreateInvoice, useInvoices } from '@/hooks/queries/use-invoices'
import { invoiceTotals, type Invoice } from '@/lib/data/invoices'
import { openSales, repeatSale, termDate } from '@/lib/wholesale'

const currency = new Intl.NumberFormat('tr-TR', {style:'currency', currency:'TRY'})
const money = (value: number) => currency.format(value)
const todayTR = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Istanbul'}).format(new Date())
const panel = 'rounded-2xl border bg-card p-5 shadow-sm space-y-4'
const field = 'h-10 w-full rounded-lg border bg-background px-3 text-sm'

export default function WholesalePage() {
  const {isManager} = useAuth()
  return isManager ? <Workspace /> : <p className="p-6">Bu ekran için yönetici yetkisi gerekir.</p>
}

function Workspace() {
  const accounts = useCurrentAccounts()
  const products = useProducts()
  const invoices = useInvoices()
  const create = useCreateInvoice()
  const cache = useQueryClient()
  const trade = useQuery({queryKey:['wholesale'],queryFn:({signal})=>api.get<TradeData>('/wholesale',signal)})
  const pending = useRef(false)
  const request = useRef('')
  const [busy,setBusy] = useState(false)
  const [edit,setEdit] = useState('')
  const [focus,setFocus] = useState('')
  const [units,setUnits] = useState<Record<string,Unit>>({})
  useEffect(()=>{
    const id = new URLSearchParams(location.search).get('belge')
    if (id) setFocus(id)
  },[])
  useEffect(()=>{
    if (focus && trade.data && invoices.data) document.getElementById('islemler')?.scrollIntoView()
  },[focus,trade.data,invoices.data])
  const router = useRouter()
  const [account, setAccount] = useState('')
  const [search, setSearch] = useState('')
  const [days, setDays] = useState(30)
  const [cart, setCart] = useState<Record<string,number>>({})
  const [note, setNote] = useState('')
  const today = todayTR()
  const due = termDate(today, days)
  if ([accounts,products,invoices,trade].some(q => q.isError)) return (
    <div className="p-6">Satış verileri alınamadı. <Button onClick={() => {
      void accounts.refetch()
      void products.refetch()
      void invoices.refetch()
      void trade.refetch()
    }}>Tekrar dene</Button></div>
  )
  if (!accounts.data || !products.data || !invoices.data || !trade.data) return <p className="p-6">Satış verileri yükleniyor…</p>

  const customers = accounts.data.filter(a => a.type === 'customer')
  const customer = customers.find(a => a.id === account)
  const history = invoices.data.filter(i => !account || i.currentAccountId === account)
  const last = account && history.filter(i => ['paid','sent','overdue'].includes(i.status))
    .sort((a,b) => b.issueDate.localeCompare(a.issueDate) || b.id.localeCompare(a.id))[0]
  const open = openSales(history, today)
  const catalog = products.data.filter(p => p.status === 'active')
  const rules = new Map(trade.data.rules.filter(r=>r.customerId===account).map(r=>[r.productId,r.terms]))
  const terms = (id:string)=>rules.get(id)??standard
  const unit = (id:string)=>units[id]??'base'
  const editing=catalog.find(p=>p.id===edit)
  const query = search.trim().toLocaleLowerCase('tr')
  const matches = catalog.filter(p => [p.name,p.sku,p.barcode].some(x =>
    x.toLocaleLowerCase('tr').includes(query)))
  const selected = catalog.filter(p => Object.hasOwn(cart,p.id))
  const items = selected.map(p=>quote(p.id,Math.round(p.salePrice*100),Math.round(p.taxRate*100),terms(p.id),cart[p.id],unit(p.id)))
  const lines = selected.map((p,i)=>({productId:p.id,product:p.name,quantity:items[i].quantity,
    unitPrice:items[i].price/100,taxRate:p.taxRate}))
  const sum=totals(items)
  const subtotal=sum.net/100, tax=(sum.gross-sum.net)/100, total=sum.gross/100
  const missing = selected.length !== Object.keys(cart).length
  const invalid = selected.some((p,i) => !cart[p.id] || items[i].quantity > p.stock || items[i].price <= 0) || sum.gross>=1e15
  const overLimit = customer && customer.creditLimit > 0 &&
    open.total + sum.gross > Math.round(customer.creditLimit*100)

  async function run(body:Record<string,unknown>) {
    if (pending.current) return false
    pending.current=true
    setBusy(true)
    let applied=false
    try {
      request.current ||= crypto.randomUUID()
      const result=await api.post<{id:string;state?:Invoice['wholesale']}>('/wholesale',{...body,requestId:request.current})
      request.current=''
      const state=result.state
      if (state) {
        await cache.cancelQueries({queryKey:['invoices']})
        cache.setQueryData<Invoice[]>(['invoices'],rows=>rows?.map((row):Invoice=>{
          if (row.id!==result.id || (row.wholesale?.movements.length??0)>state.movements.length) return row
          return {...row,wholesale:state,status:state.received===state.gross?'paid':row.dueDate<today?'overdue':'sent'}
        }))
        applied=true
      }
      if (body.kind==='sale') {
        setCart({});setNote('');setUnits({});setFocus(result.id)
      }
      if (body.kind==='price') setEdit('')
      toast.success(body.kind==='sale'?'Satış onaylandı. Stok çıkışı oluşturuldu.':'İşlem kaydedildi.')
      return true
    } catch(error) {
      toast.error(error instanceof Error ? error.message : 'Kaydı kontrol edin.')
      return false
    } finally {
      const stock=body.kind==='sale'||body.kind==='return'
      const cash=body.kind==='payment'||body.kind==='return'
      const keys:string[]=[]
      if (!applied) keys.push('wholesale')
      if (!applied && body.kind!=='price') keys.push('invoices')
      if (stock) keys.push('products')
      if (cash) keys.push('current-accounts')
      try {
        await Promise.all([refreshTradeStore(stock,cash),...keys.map(key=>cache.invalidateQueries({queryKey:[key]}))])
      } catch {
        toast.error('Güncel veriler alınamadı. İşlemi tekrarlamadan sayfayı yenileyin.')
      } finally {
        pending.current=false
        setBusy(false)
      }
    }
  }

  function add(id:string) {
    setCart(prev => ({...prev,[id]: (prev[id] ?? 0)+1}))
    setSearch('')
  }
  async function save(final=false) {
    if (!customer || !lines.length || invalid || missing || create.isPending || create.isSuccess) return
    if (todayTR() !== today) return toast.error('Gün değişti. Tarihleri kontrol edin.')
    if (!confirm(customer.name + ' · ' + money(total) + ' · Vade ' + due +
      (final?'\nSatış kesinleşir ve stoktan düşer. Tahsilat yapılmaz.':'\nTaslak kaydı stoktan düşer. Tahsilat yapılmaz.') + (overLimit ? '\nCari limit aşılacak.' : ''))) return
    if (final) return run({kind:'sale',customerId:customer.id,issueDate:today,dueDate:due,note,items})
    try {
      const result = await create.mutateAsync({currentAccountId:customer.id,customer:customer.name,
        issueDate:today,dueDate:due,note,lines,status:'draft'})
      toast.success('Taslak kaydedildi. Stok çıkışı oluşturuldu.')
      router.push('/faturalar/'+result.id)
    } catch {
      toast.error('Kayıt doğrulanamadı. Tekrar denemeden önce faturaları ve stokları kontrol edin.')
    }
  }

  return <fieldset disabled={busy||create.isPending} className="mx-auto w-full min-w-0 max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-teal-600 dark:text-teal-400">HEVRENIX</p>
        <h1 className="text-2xl font-semibold tracking-tight">Toptan Satış</h1></div>
      <a href="#islemler" className="text-sm text-primary">Tahsilat, iade ve sevkiyat ↓</a>
    </header>
    <section className="grid gap-4 rounded-2xl bg-slate-950 p-5 text-white sm:grid-cols-3">
      <div><label htmlFor="buyer" className="text-sm text-slate-300">Müşteri</label>
        <select id="buyer" className={field+' mt-1 text-foreground'} value={account}
          disabled={create.isPending} onChange={e => {
            if (Object.keys(cart).length && !confirm('Müşteriyi değiştirince sepet temizlenecek. Devam edilsin mi?')) return
            setAccount(e.target.value); setCart({}); setNote('');setEdit('');setUnits({});setFocus('')
          }}>
          <option value="">Tüm müşteriler</option>
          {customers.map(a => <option key={a.id} value={a.id}>{a.name} · {a.taxNumber || a.id}</option>)}
        </select>
        <Link href="/cari-hesaplar" className="mt-2 block text-xs text-teal-300">Cari hesapları yönet ↗</Link>
      </div>
      <div><p className="text-sm text-slate-300">Açık fatura tutarı</p>
        <p className="mt-2 text-2xl font-semibold tabular-nums">{money(open.total/100)}</p>
        <p className="text-xs text-slate-300">{open.rows.length} fatura · Taslaklar hariç</p></div>
      <div><p className="text-sm text-slate-300">Vadesi geçmiş</p>
        <p className="mt-2 text-2xl font-semibold tabular-nums text-amber-300">{money(open.late/100)}</p>
        <a className="text-xs text-teal-300" href="#vadeler">Tahsilat listesini gör ↓</a></div>
    </section>
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <section className={panel}>
        <div className="flex items-center justify-between"><h2 className="font-semibold">Ürün seç</h2>
          <Link href="/urunler" className="text-sm text-primary">Ürün kartları ↗</Link></div>
        <Input aria-label="Ürün ara" placeholder="Ürün adı, kod veya barkod" value={search}
          onChange={e => setSearch(e.target.value)} onKeyDown={e => {
            if (e.key !== 'Enter' || !query) return
            const p = matches.find(p => p.barcode === search.trim()) ?? (matches.length === 1 ? matches[0] : null)
            if (p && ((cart[p.id] ?? 0)+1)*factor(unit(p.id),terms(p.id)) <= p.stock) add(p.id)
          }}/>
        <div className="max-h-96 divide-y overflow-auto">
          {!matches.length && <p className="text-sm text-muted-foreground">Eşleşen aktif ürün yok.</p>}
          {matches.map(p => <div key={p.id} className="flex items-center gap-3 py-3 text-sm">
            <div className="min-w-0 flex-1"><div className="font-medium">{p.name}</div>
              <span className="text-xs text-muted-foreground">{p.sku} · Stok {p.stock} {p.unit}</span></div>
            <span>{money(quote(p.id,Math.round(p.salePrice*100),0,terms(p.id),1,'base').price/100)}</span>
            {customer && <Button size="sm" variant="ghost" onClick={()=>setEdit(edit===p.id?'':p.id)}>Koşullar</Button>}
            <Button size="icon" variant="outline" aria-label={p.name+' ekle'} onClick={()=>add(p.id)}
              disabled={(!terms(p.id).special && p.salePrice<=0) || ((cart[p.id] ?? 0)+1)*factor(unit(p.id),terms(p.id))>p.stock}><Plus/></Button>
          </div>)}
        </div>
        {customer && editing && <PriceEditor key={customer.id+':'+edit} product={editing} customerId={customer.id}
          initial={terms(edit)} busy={busy} run={run}/>}
        <p className="text-xs text-muted-foreground">Fiyatlar KDV hariçtir. Müşteri seçip Koşullar ile ambalaj ve fiyat tanımlayın. Tek depo için toplam stok gösterilir.</p>
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Vadeli satış</h2>
          {last && <Button variant="outline" size="sm" disabled={!!Object.keys(cart).length} onClick={()=>{
            const copy = repeatSale(last,new Set(catalog.map(p=>p.id)))
            if (!copy) return toast.error('Önceki satışta katalogda bulunmayan ürün var.')
            if (Object.values(copy).some(n=>!Number.isInteger(n))) return toast.error('Kesirli miktar için standart faturayı kullanın.')
            setUnits({}); setCart(copy)
            toast.success('Güncel fiyatlarla eklendi. Miktarları kontrol edin.')
          }}><RotateCcw/>Son satışı tekrarla</Button>}</div>
        {!selected.length && <p className="text-sm text-muted-foreground">Sepete ürün ekleyerek başlayın.</p>}
        {missing && <Button variant="outline" onClick={()=>setCart({})}>Pasif ürün var · Sepeti temizle</Button>}
        {selected.map((p,i)=><div key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
          <div className="w-full">{p.name}<p className="text-xs text-muted-foreground">{items[i].quantity} {p.unit} × {money(items[i].price/100)} · KDV %{p.taxRate}</p>
            {items[i].quantity>p.stock && <p className="text-destructive">Stok yetersiz</p>}</div>
          <select className="h-9 rounded-lg border bg-background" aria-label={p.name+' ambalajı'} value={unit(p.id)}
            onChange={e=>setUnits({...units,[p.id]:e.target.value as Unit})}>
            <option value="base">{p.unit}</option>
            <option value="pack" disabled={terms(p.id).pack<=1}>Paket × {terms(p.id).pack}</option>
            <option value="box" disabled={factor('box',terms(p.id))<=1}>Koli × {factor('box',terms(p.id))}</option>
          </select>
          <Input className="w-24" type="number" min="1" step="1" max={p.stock}
            aria-label={p.name+' miktarı'} value={cart[p.id] || ''} onChange={e=>setCart({...cart,[p.id]:Math.min(999999999,Math.max(0,Math.floor(Number(e.target.value)||0)))})}/>
          <span>{money(lines[i].unitPrice*lines[i].quantity)}</span>
          <Button size="icon" variant="ghost" aria-label={p.name+' çıkar'} onClick={()=>{
            const next={...cart};delete next[p.id];setCart(next);setUnits({...units,[p.id]:'base'})
          }}><Trash2/></Button>
        </div>)}
        <label className="block text-sm">Vade · {due.split('-').reverse().join('.')}
          <select className={field+' mt-1'} value={days} onChange={e=>setDays(Number(e.target.value))}>
            {[0,7,15,30,45,60,90].map(d=><option key={d} value={d}>{d ? d+' gün' : 'Bugün'}</option>)}
          </select></label>
        <Input placeholder="Sipariş referansı veya not" aria-label="Sipariş notu" value={note} onChange={e=>setNote(e.target.value)}/>
        <div className="space-y-2 border-t pt-3 text-sm tabular-nums">
          <p className="flex justify-between">Ara toplam <span>{money(subtotal)}</span></p>
          <p className="flex justify-between">KDV <span>{money(tax)}</span></p>
          <p className="flex justify-between text-lg font-semibold">Genel toplam <span>{money(total)}</span></p>
        </div>
        {overLimit && <p role="alert" className="text-sm text-destructive">Açık faturalar ve bu satış, {money(customer.creditLimit)} cari limitini aşıyor.</p>}
        <p className="text-xs text-muted-foreground">İki seçenek de stoktan düşer. Kısmi tahsilat, iade ve sevkiyat için satışı onaylayın. Standart taslakta bu işlemler yoktur. Resmî e-belge gönderilmez.</p>
        <Button className="w-full" disabled={!customer || !lines.length || invalid || missing || create.isPending || create.isSuccess}
          onClick={()=>save(true)}>{!customer ? 'Önce müşteri seçin' : 'Toptan satışı onayla'}</Button>
        <Button variant="outline" className="w-full" disabled={!customer || !lines.length || invalid || missing || create.isPending || create.isSuccess}
          onClick={()=>save()}>Fatura taslağı oluştur</Button>
      </section>
    </div>
    <Operations data={trade.data} sales={history} run={run} busy={busy} focus={focus} choose={setFocus}/>
    <section className={panel} id="vadeler">
      <h2 className="font-semibold">Tahsilat listesi</h2>
      {!open.rows.length && <p className="text-sm text-muted-foreground">Açık fatura yok.</p>}
      <div className="max-h-80 divide-y overflow-auto">{open.rows.map(i=>
        <Link key={i.id} href={'/faturalar/'+i.id} className="flex items-center gap-3 py-3 text-sm hover:text-primary">
          <div className="flex-1">{i.customer}<p className="text-xs text-muted-foreground">{i.id}</p></div>
          <span className={i.dueDate<today?'text-destructive':''}>{i.dueDate<today?'Gecikmiş · ':''}{i.dueDate.split('-').reverse().join('.')}</span>
          <strong>{money(i.wholesale?(i.wholesale.gross-i.wholesale.received)/100:invoiceTotals(i.lines).total)}</strong><ArrowUpRight className="size-4"/>
        </Link>)}</div>
    </section>
  </fieldset>
}
