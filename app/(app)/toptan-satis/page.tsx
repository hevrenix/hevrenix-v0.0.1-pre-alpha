'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { clearFilter, counterPageSize, type CounterResults } from '@/lib/auto-parts'
import { PartDetails, PartEditor, VehicleFilters } from './parts'
import {Garage} from './garage'
import {vehicleFits,type CustomerVehicle} from '@/lib/customer-vehicles'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { factor, quote, standard, totals, type TradeData, type Unit } from '@/lib/trade'
import { Operations, PriceEditor } from './operations'
import { ArrowUpRight, Plus, RotateCcw, Trash2, Search, ShoppingBasket } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { refreshTradeStore } from '@/hooks/use-erp-store'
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
  const [garage,setGarage]=useState<CustomerVehicle|null>(null)
  const [savingVehicle,setSavingVehicle]=useState(false)
  const [search, setSearch] = useState('')
  const [filter,setFilter]=useState(clearFilter)
  const [partId,setPartId]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const [choices,setChoices]=useState<Record<string,string>>({})
  useEffect(()=>{
    function focusSearch(e:KeyboardEvent) {
      if(e.key==='F2'&&!document.querySelector('dialog[open]')) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown',focusSearch)
    return ()=>window.removeEventListener('keydown',focusSearch)
  },[])
  const [page,setPage]=useState(0)
  const [term,setTerm]=useState('')
  const resultsBox=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const timer=setTimeout(()=>setTerm(search),search?220:0)
    return ()=>clearTimeout(timer)
  },[search])
  useEffect(()=>{resultsBox.current?.scrollTo(0,0)},[term,page,filter])
  const [days, setDays] = useState(30)
  const [cart, setCart] = useState<Record<string,number>>({})
  const ids=[...new Set([...Object.keys(cart),edit,partId].filter(Boolean))]
  const params={search:term,page,filter,ids}
  const products=useQuery({
    queryKey:['products','counter',params],
    queryFn:({signal})=>api.post<CounterResults>('/products/counter',params,signal),
    placeholderData:keepPreviousData,staleTime:0,gcTime:15000,retry:false,
  })
  const waiting=search!==term||products.isPlaceholderData
  const matches=waiting?[]:products.data?.matches??[]
  const catalog=[...new Map([...(products.data?.pinned??[]),...(products.data?.matches??[]).map(r=>r.p)].map(p=>[p.id,p])).values()]
  const partProduct=catalog.find(p=>p.id===partId)
  const [note, setNote] = useState('')
  const today = todayTR()
  const due = termDate(today, days)
  if ([accounts,invoices,trade].some(q => q.isError)) return (
    <div className="p-6">Satış verileri alınamadı. <Button onClick={() => {
      void accounts.refetch()
      void products.refetch()
      void invoices.refetch()
      void trade.refetch()
    }}>Tekrar dene</Button></div>
  )
  if (!accounts.data || !invoices.data || !trade.data) return <p className="p-6">Satış verileri yükleniyor…</p>

  const customers = accounts.data.filter(a => a.type === 'customer')
  const customer = customers.find(a => a.id === account)
  const linked=garage?.customerId===account?garage:null
  const history = invoices.data.filter(i => !account || i.currentAccountId === account)
  const last = account && history.filter(i => ['paid','sent','overdue'].includes(i.status))
    .sort((a,b) => b.issueDate.localeCompare(a.issueDate) || b.id.localeCompare(a.id))[0]
  const open = openSales(history, today)
  const rules = new Map(trade.data.rules.filter(r=>r.customerId===account).map(r=>[r.productId,r.terms]))
  const terms = (id:string)=>rules.get(id)??standard
  const unit = (id:string)=>units[id]??'base'
  const editing=catalog.find(p=>p.id===edit)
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
        setCart({});setNote('');setUnits({});setChoices({});setGarage(null);setFocus(result.id)
      }
      if (body.kind==='price') setEdit('')
      toast.success(body.kind==='sale'?'Satış onaylandı. Stok çıkışı oluşturuldu.':'İşlem kaydedildi.')
      return true
    } catch(error) {
      toast.error(error instanceof Error ? error.message : 'Kaydı kontrol edin.')
      return false
    } finally {
      const stock=body.kind==='sale'||body.kind==='return'&&!body.claimId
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
    if(!Object.hasOwn(cart,id)&&Object.keys(cart).length>=500) return toast.error('Sepete en fazla 500 farklı ürün eklenebilir.')
    setPage(0)
    setCart(prev => ({...prev,[id]: (prev[id] ?? 0)+1}))
    setSearch('')
  }
  async function save(final=false) {
    if (!customer || !lines.length || invalid || missing || create.isPending || create.isSuccess) return
    if (todayTR() !== today) return toast.error('Gün değişti. Tarihleri kontrol edin.')
    if (!confirm(customer.name + ' · ' + money(total) + ' · Vade ' + due +
      (linked?(final?'\nAraç · '+(linked.plate||linked.vin.slice(-6))+' · '+linked.make+' '+linked.model:'\nStandart taslak araç geçmişine eklenmez.'):'')+
      (final?'\nSatış kesinleşir ve stoktan düşer. Tahsilat yapılmaz.':'\nTaslak kaydı stoktan düşer. Tahsilat yapılmaz.') + (overLimit ? '\nCari limit aşılacak.' : ''))) return
    if (final) return run({kind:'sale',customerId:customer.id,issueDate:today,dueDate:due,note,
      customerVehicle:linked?{id:linked.id,revision:linked.revision}:undefined,
      items:items.map((item,i)=>{
        const part=selected[i].part
        const choice=part&&choices[part.revision]
        return {...item,partRevision:part?.revision??null,vehicleIndex:choice?Number(choice):undefined}
      })})
    try {
      const result = await create.mutateAsync({currentAccountId:customer.id,customer:customer.name,
        issueDate:today,dueDate:due,note,lines,status:'draft'})
      toast.success('Taslak kaydedildi. Stok çıkışı oluşturuldu.')
      router.push('/faturalar/'+result.id)
    } catch {
      toast.error('Kayıt doğrulanamadı. Tekrar denemeden önce faturaları ve stokları kontrol edin.')
    }
  }

  return <fieldset disabled={busy||create.isPending||savingVehicle} className="mx-auto w-full min-w-0 max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-teal-600 dark:text-teal-400">HEVRENIX · OTO YEDEK PARÇA</p>
        <h1 className="text-2xl font-semibold tracking-tight">Toptan Satış</h1></div>
      <a href="#islemler" className="text-sm text-primary">Tahsilat, iade ve sevkiyat ↓</a>
    </header>
    <section className="grid gap-4 rounded-2xl bg-slate-950 p-5 text-white sm:grid-cols-3">
      <div><label htmlFor="buyer" className="text-sm text-slate-300">Usta / müşteri</label>
        <select id="buyer" className={field+' mt-1 text-foreground'} value={account}
          disabled={create.isPending} onChange={e => {
            if (Object.keys(cart).length && !confirm('Müşteriyi değiştirince sepet temizlenecek. Devam edilsin mi?')) return
            setAccount(e.target.value); setGarage(null);setCart({}); setNote('');setEdit('');setUnits({});setChoices({});setFocus('')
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
    <Garage account={account} customers={customers} invoices={invoices.data} selected={linked} saving={setSavingVehicle}
      select={v=>{
        if(v&&v.customerId!==account){
          if(Object.keys(cart).length&&!confirm('Araç müşterisine geçerken sepet temizlenecek. Devam edilsin mi?')) return
          setAccount(v.customerId);setCart({});setNote('');setEdit('');setUnits({});setFocus('')
        }
        if(v?.revision!==linked?.revision) setChoices({})
        setGarage(v)
      }}
      show={id=>{setFocus(id);document.getElementById('islemler')?.scrollIntoView()}}/>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <section className={panel}>
        <div className="flex items-center justify-between"><h2 className="font-semibold">Parça tezgâhı</h2>
          <Link href="/urunler/yeni" className="text-sm text-primary">Yeni ürün ↗</Link></div>
        <div className="relative">
        <Search className="absolute left-3 top-3.5 size-5 text-muted-foreground"/>
        <Input ref={input} maxLength={160} className="h-12 rounded-xl bg-muted/40 pl-10 pr-14" aria-label="Ürün ara" placeholder="OEM, barkod, raf veya araç ve parça adı" value={search}
          onChange={e => {setSearch(e.target.value);setPage(0)}} onKeyDown={async e => {
            if(e.key==='Escape'){setSearch('');setPage(0);return}
            if (e.key !== 'Enter' || !search.trim()) return
            if(e.repeat||pending.current) return
            let p=products.data?.exact
            if(waiting||!products.data){
              pending.current=true;setBusy(true)
              try {
                p=(await api.post<CounterResults>('/products/counter',{...params,search})).exact
              } catch {return toast.error('Barkod sorgulanamadı. Tekrar deneyin.')}
              finally {pending.current=false;setBusy(false);requestAnimationFrame(()=>input.current?.focus())}
            }
            if(!p) return toast.info('Hızlı eklemek için tek bir tam barkod veya stok kodu girin.')
            if(!terms(p.id).special&&p.salePrice<=0) return toast.error('Satış fiyatı tanımlayın.')
            if (((cart[p.id] ?? 0)+1)*factor(unit(p.id),terms(p.id)) <= p.stock) add(p.id)
            else toast.error('Bu ambalaj için stok yetersiz.')
          }}/>
        <kbd className="pointer-events-none absolute right-3 top-3 rounded border bg-background px-2 py-0.5 text-xs text-muted-foreground">{search?'Esc':'F2'}</kbd>
        </div>
        <VehicleFilters choices={products.data?.options??{make:[],model:[],engine:[]}} f={filter} set={v=>{setFilter(v);setPage(0)}}/>
        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
          <span aria-live="polite">{waiting||products.isPending?'Katalog aranıyor…':products.isError?'Arama başarısız':(products.data?.total??0)+' sonuç'} · Araç uyumunu satış öncesi doğrulayın.</span>
          <button type="button" className="text-primary" onClick={()=>{setFilter(clearFilter);setSearch('');setPage(0)}}>Sıfırla</button>
        </div>
        {partProduct && <PartEditor key={partId} p={partProduct} close={()=>setPartId('')}/>}
        {products.isError&&<Button variant="outline" onClick={()=>void products.refetch()}>Kataloğu yeniden yükle</Button>}
        <div ref={resultsBox} className="max-h-[55vh] space-y-2 overflow-auto">
          {!waiting&&products.isSuccess&&!matches.length && <p className="text-sm text-muted-foreground">Eşleşen aktif ürün yok.</p>}
          {matches.map(({p,matched,rank,vehicleSearch,year}) => <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-xl border p-3 text-sm hover:border-teal-500/60 focus-within:border-teal-500">
            <div className="min-w-32 flex-1 break-words"><div className="font-semibold">{p.name}</div>
              <span className="font-mono text-xs text-muted-foreground">{p.sku}</span>
              {rank===0&&<span className="ml-2 text-xs font-medium text-teal-700 dark:text-teal-300">Tam kod</span>}
              <p className="text-xs text-muted-foreground">Stok {p.stock} {p.unit}</p></div>
            <span className="font-semibold tabular-nums">{money(quote(p.id,Math.round(p.salePrice*100),0,terms(p.id),1,'base').price/100)}</span>
            {customer && <Button size="sm" variant="ghost" onClick={()=>setEdit(edit===p.id?'':p.id)}>Koşullar</Button>}
            <Button size="icon" variant="outline" aria-label={p.name+' ekle'} onClick={()=>add(p.id)}
              disabled={(!terms(p.id).special && p.salePrice<=0) || ((cart[p.id] ?? 0)+1)*factor(unit(p.id),terms(p.id))>p.stock}><Plus/></Button>
            <PartDetails p={p} matched={matched} edit={()=>setPartId(p.id)} showGroup={()=>{
              if(vehicleSearch&&matched.length>1&&search.trim()) return toast.info('Muadiller için araç ve motor seçimini daraltın.')
              const v=vehicleSearch&&matched.length===1?matched[0]:undefined
              setSearch('');setPage(0);setFilter({...filter,...(v?{make:v.make,model:v.model,engine:v.engine,year}:{}),group:p.part!.group})
            }}/>
          </div>)}
        </div>
        {(page>0||(products.data?.total??0)>counterPageSize)&&<div className="flex items-center justify-between text-sm">
          <Button variant="outline" size="sm" disabled={waiting||page===0} onClick={()=>setPage(page-1)}>Önceki</Button>
          <span>Sayfa {page+1} / {Math.max(1,Math.ceil((products.data?.total??0)/counterPageSize))}</span>
          <Button variant="outline" size="sm" disabled={waiting||(page+1)*counterPageSize>=(products.data?.total??0)} onClick={()=>setPage(page+1)}>Sonraki</Button>
        </div>}
        {customer && editing && <PriceEditor key={customer.id+':'+edit} product={editing} customerId={customer.id}
          initial={terms(edit)} busy={busy} run={run}/>}
        <p className="text-xs text-muted-foreground">Fiyatlar KDV hariçtir. Müşteri seçip Koşullar ile ambalaj ve fiyat tanımlayın. Tek depo için toplam stok gösterilir.</p>
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold"><ShoppingBasket className="size-5"/>Vadeli satış <span className="rounded-full bg-muted px-2 py-1 text-xs">{selected.length} kalem</span></h2>
          {last && <Button variant="outline" size="sm" disabled={!!Object.keys(cart).length} onClick={async()=>{
            const previous=last.lines.flatMap(l=>l.productId?[l.productId]:[])
            setBusy(true)
            let rows
            try {rows=await api.post<CounterResults>('/products/counter',{...params,ids:[...new Set(previous)]})}
            catch {return toast.error('Önceki satışın ürünleri alınamadı.')}
            finally {setBusy(false)}
            const copy = repeatSale(last,new Set(rows.pinned.map(p=>p.id)))
            if (!copy) return toast.error('Önceki satışta katalogda bulunmayan ürün var.')
            if (Object.values(copy).some(n=>!Number.isInteger(n))) return toast.error('Kesirli miktar için standart faturayı kullanın.')
            setUnits({}); setChoices({}); setCart(copy)
            toast.success('Güncel fiyatlarla eklendi. Miktarları kontrol edin.')
          }}><RotateCcw/>Son satışı tekrarla</Button>}</div>
        {!selected.length && <p className="text-sm text-muted-foreground">Sepete ürün ekleyerek başlayın.</p>}
        {missing && products.isSuccess&&!waiting&&<Button variant="outline" onClick={()=>{setCart({});setChoices({})}}>Pasif ürün var · Sepeti temizle</Button>}
        {selected.map((p,i)=><div key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
          <div className="w-full">{p.name}<p className="text-xs text-muted-foreground">{items[i].quantity} {p.unit} × {money(items[i].price/100)} · KDV %{p.taxRate}</p>
            {items[i].quantity>p.stock && <p className="text-destructive">Stok yetersiz</p>}</div>
          {p.part&&<div className="w-full min-w-0 space-y-2 rounded-lg bg-muted/50 p-3 text-xs">
            <p className="break-all font-medium">{p.sku} {p.part.shelf&&' · Raf '+p.part.shelf} {p.part.warranty>0&&' · '+p.part.warranty+' ay garanti'}</p>
            {!!p.part.vehicles.length&&<>
              <select className={field} aria-label={p.name+' için araç kaydı'} value={choices[p.part.revision]??''}
                onChange={e=>setChoices({...choices,[p.part!.revision]:e.target.value})}>
                <option value="">Araç seçilmedi · Sadece parça kodu</option>
                {p.part.vehicles.map((v,j)=><option key={j} value={j} disabled={!!linked&&!vehicleFits(v,linked)}>{v.make} {v.model} · {v.engine} · {v.from}–{v.to} · {v.source}</option>)}
              </select>
              <p className="text-muted-foreground">Araç bilgisi yalnızca onaylı toptan satışa kaydedilir.</p>
              {linked&&!p.part.vehicles.some(v=>vehicleFits(v,linked))&&<p className="text-destructive">Seçilen araçla eşleşen uyum kaydı yok. Kodla satıştan önce kontrol edin.</p>}
            </>}
          </div>}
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
            if(p.part) setChoices({...choices,[p.part.revision]:''})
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
