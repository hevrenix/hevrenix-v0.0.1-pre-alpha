'use client'

import {useEffect,useRef,useState} from 'react'
import Link from 'next/link'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {ScanBarcode,ShoppingBasket,Pause,Play,Trash2,Plus,Minus} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {useAuth} from '@/hooks/use-auth'
import {refreshTradeStore,useErpCollections} from '@/hooks/use-erp-store'
import {api} from '@/lib/api/client'
import type {Product} from '@/lib/data/products'
import {clearFilter,counterPageSize,type CounterResults} from '@/lib/auto-parts'
import {lira} from '@/lib/journal'
import {cashDifference,retailTotals,type RetailLine} from '@/lib/retail'

type Item=RetailLine & {id:string;name:string;sku:string;stock:number;unit:string}
type Basket={customer:string;items:Item[]}
const walkIn='Perakende müşteri'
const panel='min-w-0 space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-5'
const incl=(price:number,tax:number,quantity=1)=>lira(retailTotals([{price,tax,quantity}]).gross)

export default function CounterPage(){
  const {isManager}=useAuth()
  return isManager?<Register/>:<p>Hızlı satış yetkiniz yok.</p>
}

function Register(){
  const {financeAccounts,hydrated,collectionErrors}=useErpCollections(false)
  const cache=useQueryClient()
  const [search,setSearch]=useState('')
  const [term,setTerm]=useState('')
  const [page,setPage]=useState(0)
  const [customer,setCustomer]=useState(walkIn)
  const [items,setItems]=useState<Item[]>([])
  const [held,setHeld]=useState<Basket[]>([])
  const [account,setAccount]=useState('')
  const [cash,setCash]=useState('')
  const [last,setLast]=useState<{id:string;gross:bigint;change:bigint|null}>()
  const [busy,setBusy]=useState(false)
  const [scanning,setScanning]=useState(false)
  const [uncertain,setUncertain]=useState(false)
  const request=useRef('')
  const pending=useRef(false)
  const scanner=useRef<HTMLInputElement>(null)
  const checkout=useRef<HTMLButtonElement>(null)
  const box=useRef<HTMLDivElement>(null)
  const locked=busy||uncertain||scanning
  const wallets=financeAccounts.filter(a=>a.active&&a.currency==='TRY')
  const wallet=wallets.find(a=>a.id===account)
  const {net,tax,gross}=retailTotals(items)
  const isCash=wallet?.type==='cash'
  const difference=isCash?cashDifference(gross,cash):null
  const valid=!!wallet&&!!customer.trim()&&gross>BigInt(0)&&gross<BigInt('1000000000000000')&&
    (!isCash||difference!==null&&difference>=BigInt(0))

  useEffect(()=>{
    const timer=setTimeout(()=>setTerm(search),search?200:0)
    return ()=>clearTimeout(timer)
  },[search])
  useEffect(()=>{box.current?.scrollTo(0,0)},[term,page])
  useEffect(()=>{
    function shortcuts(e:KeyboardEvent){
      if(e.key==='F2'){e.preventDefault();scanner.current?.focus();scanner.current?.select()}
      if(e.key==='F9'&&!e.repeat){e.preventDefault();checkout.current?.click()}
    }
    window.addEventListener('keydown',shortcuts)
    return ()=>window.removeEventListener('keydown',shortcuts)
  },[])
  const params={filter:clearFilter,search:term,ids:[],page}
  const catalog=useQuery({
    queryKey:['products','retail',params],enabled:term===search&&!scanning,
    queryFn:({signal})=>api.post<CounterResults>('/products/counter',params,signal),
    gcTime:15000,retry:false,
  })
  const results=term===search?catalog.data:undefined
  function resetPayment(){setAccount('');setCash('')}
  function reset(){
    setItems([]);setCustomer(walkIn);resetPayment();setSearch('');setPage(0)
  }
  function hold(){
    if(!items.length||held.length>=5) return
    setHeld([...held,{customer,items}]);reset();scanner.current?.focus()
  }
  async function restore(index:number){
    if(pending.current) return
    const saved=held[index]
    pending.current=true;setBusy(true)
    try{
      const {pinned}=await api.post<CounterResults>('/products/counter',{...params,search:'',page:0,ids:saved.items.map(i=>i.id)})
      const updated:Item[]=[]
      for(const item of saved.items){
        const p=pinned.find(row=>row.id===item.id)
        if(!p||!p.salePrice||p.stock<item.quantity){
          toast.error(item.sku+' için fiyat veya stok uygun değil. Sepet beklemede kaldı.')
          return
        }
        updated.push({...item,sku:p.sku,name:p.name,stock:p.stock,unit:p.unit,price:p.salePrice,tax:p.taxRate})
      }
      if(updated.some((p,i)=>p.price!==saved.items[i].price||p.tax!==saved.items[i].tax)&&
        !confirm('Fiyat veya KDV değişti. Yeni toplam '+lira(retailTotals(updated).gross)+' ile devam edilsin mi?')) return
      const next=held.filter((_,i)=>i!==index)
      if(items.length) next.push({items,customer})
      setHeld(next);reset();setItems(updated);setCustomer(saved.customer)
    }catch{toast.error('Sepet kontrol edilemedi. Tekrar deneyin.')}
    finally{pending.current=false;setBusy(false)}
  }
  function change(item:Item,n:number){
    if(n<0||!Number.isInteger(n)||n>Math.min(item.stock,999999)) return toast.error('Stok veya miktar sınırı aşıldı.')
    setItems(items.map(i=>i.id===item.id?{...i,quantity:n}:i).filter(i=>i.quantity))
    setCash('')
  }
  function add(p:Product){
    const row=items.find(i=>i.id===p.id)
    if(!p.salePrice||p.stock<(row?.quantity??0)+1) return toast.error('Fiyat veya stok yetersiz.')
    if(row){
      if(p.salePrice!==row.price||p.taxRate!==row.tax) return toast.error('Fiyat değişti. Satırı silip tekrar ekleyin.')
      change({...row,stock:p.stock},row.quantity+1)
    }else{
      if(items.length>=100) return toast.error('Sepete en fazla 100 farklı ürün eklenebilir.')
      setItems([...items,{id:p.id,sku:p.sku,unit:p.unit,name:p.name,stock:p.stock,price:p.salePrice,tax:p.taxRate,quantity:1}])
    }
    setCash('');setSearch('');setPage(0);scanner.current?.focus()
  }
  async function scan(){
    if(pending.current||locked||!search.trim()) return
    pending.current=true;setScanning(true)
    try{
      const data=results??await api.post<CounterResults>('/products/counter',{...params,search})
      if(data.exact) add(data.exact)
      else toast.error('Tek bir tam barkod veya stok kodu bulunamadı. Listeden seçin.')
    }catch{toast.error('Barkod sorgulanamadı.')}
    finally{pending.current=false;setScanning(false);requestAnimationFrame(()=>scanner.current?.focus())}
  }
  async function pay(){
    if(pending.current||(!valid&&!uncertain)||!items.length) return
    if(!uncertain&&!confirm(customer+' · '+wallet?.name+' · '+lira(gross)+' tahsil edildi mi?'+
      (difference!==null?' Para üstü '+lira(difference)+'.':'')+' Fatura ve stok çıkışı oluşturulacak.')) return
    pending.current=true;setBusy(true)
    request.current ||= crypto.randomUUID()
    try{
      const {id}=await api.post<{id:string}>('/invoices/counter',{
        requestId:request.current,customer,financeAccountId:account,
        items:items.map(({id,quantity,price,tax})=>({id,quantity,price,tax})),
      })
      request.current='';setUncertain(false);setLast({id,gross,change:difference});reset()
      toast.success('Satış kaydedildi.')
      void cache.invalidateQueries()
      void refreshTradeStore(true,true).catch(()=>toast.error('Satış kaydedildi. Kasa verilerini yenileyin.'))
    }catch(e){
      if(!(e instanceof Error&&'status' in e&&[400,403,409,422].includes(Number(e.status)))) setUncertain(true)
      else if(!uncertain) request.current=''
      toast.error(e instanceof Error?e.message:'İşlem doğrulanamadı.')
    }finally{pending.current=false;setBusy(false);requestAnimationFrame(()=>scanner.current?.focus())}
  }
  return <div className="mx-auto w-full max-w-7xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-teal-700 dark:text-teal-300">HEVRENIX · PERAKENDE</p>
        <h1 className="text-2xl font-semibold tracking-tight">Hızlı Satış</h1></div>
      <div className="flex gap-4 text-xs text-muted-foreground"><span>F2 · Ürün ara</span><span>F9 · Tahsilatı kaydet</span></div>
    </header>
    {last&&<div role="status" className="flex flex-wrap justify-between gap-2 rounded-xl bg-teal-500/10 p-4 text-sm">
      <strong>Son satış · {lira(last.gross)} {last.change!==null&&' · Para üstü '+lira(last.change)}</strong>
      <Link className="underline" href={'/faturalar/'+encodeURIComponent(last.id)}>Faturayı aç · {last.id}</Link>
    </div>}
    {!!held.length&&<fieldset disabled={locked} className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 p-3 text-sm">
      <span>Bekleyen sepetler · {held.length}/5</span>
      {held.map((h,i)=><div key={i} className="flex min-w-0 items-center">
        <Button variant="outline" size="sm" className="min-w-0" onClick={()=>void restore(i)}><Play/><span className="truncate">{h.customer} · {lira(retailTotals(h.items).gross)}</span></Button>
        <Button size="icon" variant="ghost" aria-label={'Bekleyen sepeti sil '+(i+1)} onClick={()=>{if(confirm('Bekleyen sepet silinsin mi?')) setHeld(held.filter((_,j)=>j!==i))}}><Trash2/></Button>
      </div>)}
      <p className="w-full text-xs text-muted-foreground">Bu sayfadan ayrılınca bekleyen sepetler silinir. Stok ayrılmaz. Sepet açıldığında mevcut sepet beklemeye alınır.</p>
    </fieldset>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <fieldset disabled={locked} className={panel}>
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Parça bul</h2>
          <span className="text-xs text-muted-foreground">Fiyatlar KDV dahil</span></div>
        <form className="relative" onSubmit={e=>{e.preventDefault();void scan()}}>
          <ScanBarcode className="absolute left-3 top-3.5 size-5 text-muted-foreground"/>
          <Input ref={scanner} autoFocus maxLength={160} className="h-12 rounded-xl pl-10" aria-label="Barkod veya stok kodu"
            placeholder="Barkod, SKU, OEM, raf veya araç" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}
            onKeyDown={e=>{if(e.key==='Escape'){setSearch('');setPage(0)}}}/>
        </form>
        <p className="text-xs text-muted-foreground" aria-live="polite">{results?results.total+' sonuç':catalog.isError?'Katalog alınamadı':'Aranıyor…'} · Tam barkod veya SKU için Enter</p>
        {catalog.isError&&<Button variant="outline" onClick={()=>void catalog.refetch()}>Tekrar dene</Button>}
        <div ref={box} className="max-h-[55vh] space-y-2 overflow-auto">
          {results?.matches.map(({p,matched,vehicleSearch})=>{
            const count=items.find(i=>i.id===p.id)?.quantity??0
            const v=vehicleSearch?matched[0]:null
            return <button key={p.id} type="button" disabled={!p.salePrice||p.stock<count+1} onClick={()=>add(p)}
              className="flex w-full flex-wrap items-center gap-3 rounded-xl border p-3 text-left text-sm hover:border-teal-500 disabled:opacity-60">
              <span className="min-w-32 flex-1 break-words"><strong>{p.name}</strong>
                <span className="mt-1 block text-xs text-muted-foreground">{p.sku} · {p.brand} · Stok {p.stock} {p.unit}</span>
                {p.part?.shelf&&<span className="mt-1 inline-block rounded bg-teal-500/10 px-2 py-1 text-xs">Raf {p.part.shelf}</span>}
                {v&&<small className="block">{v.make} {v.model} · {v.engine} · {v.from}–{v.to} · {v.source}</small>}
              </span>
              <span className="text-right font-semibold tabular-nums">{p.salePrice?incl(p.salePrice,p.taxRate):'Fiyat yok'}
                {!!count&&<small className="block text-muted-foreground">Sepette {count}</small>}</span>
              <Plus className="size-4"/>
            </button>
          })}
          {results&&!results.total&&<p className="py-8 text-center text-sm text-muted-foreground">Ürün bulunamadı.</p>}
        </div>
        {(page>0||(results?.total??0)>counterPageSize)&&<div className="flex items-center justify-between text-sm">
          <Button variant="outline" disabled={!page} onClick={()=>setPage(page-1)}>Önceki</Button>
          <span>Sayfa {page+1}</span>
          <Button variant="outline" disabled={(page+1)*counterPageSize>=(results?.total??0)} onClick={()=>setPage(page+1)}>Sonraki</Button>
        </div>}
      </fieldset>
      <section className={panel}>
        <fieldset disabled={locked} className="min-w-0 space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold"><ShoppingBasket className="size-5"/>Sepet · {items.length} kalem</h2>
            <Button variant="outline" size="sm" disabled={!items.length||held.length>=5} onClick={hold}><Pause/>Beklet</Button>
          </div>
          <label className="block">Müşteri<Input className="mt-1" value={customer} maxLength={255} onChange={e=>setCustomer(e.target.value)}/></label>
          <div className="max-h-72 divide-y overflow-auto">
            {items.map(item=><div key={item.id} className="space-y-2 py-3">
              <div className="flex justify-between gap-2"><span className="break-all font-medium">{item.name}</span>
                <strong className="shrink-0 tabular-nums">{incl(item.price,item.tax,item.quantity)}</strong></div>
              <p className="text-xs text-muted-foreground">{item.sku} · {incl(item.price,item.tax)} / {item.unit} · %{item.tax} KDV</p>
              <div className="flex items-center gap-2">
                <Button size="icon" variant="outline" aria-label="Azalt" onClick={()=>change(item,item.quantity-1)}><Minus/></Button>
                <Input type="number" aria-label={item.sku+' miktarı'} className="w-20 text-center" min={1} max={Math.floor(item.stock)}
                  value={item.quantity} onFocus={e=>e.target.select()} onChange={e=>{if(e.target.value) change(item,Number(e.target.value))}}/>
                <Button size="icon" variant="outline" aria-label="Artır" disabled={item.quantity+1>item.stock} onClick={()=>change(item,item.quantity+1)}><Plus/></Button>
                <Button className="ml-auto" variant="ghost" aria-label={item.sku+' sil'} onClick={()=>change(item,0)}><Trash2/></Button>
              </div>
            </div>)}
            {!items.length&&<p className="rounded-xl border border-dashed py-7 text-center text-muted-foreground">Sepet boş · Barkod okutun veya ürün seçin.</p>}
          </div>
          <div className="space-y-2 rounded-xl bg-slate-950 p-4 text-slate-300 tabular-nums">
            <p className="flex justify-between">Ara toplam <span>{lira(net)}</span></p>
            <p className="flex justify-between">KDV <span>{lira(tax)}</span></p>
            <p className="flex flex-wrap items-center justify-between gap-1 border-t border-slate-700 pt-3 font-medium text-white">Toplam <strong className="text-2xl">{lira(gross)}</strong></p>
          </div>
          <select className="h-11 w-full rounded-lg border bg-background px-3" aria-label="Tahsilat hesabı" value={account}
            onChange={e=>{setAccount(e.target.value);setCash('')}}>
            <option value="">Tahsilat hesabı seçin</option>
            {wallets.map(a=><option key={a.id} value={a.id}>{a.type==='cash'?'Nakit':'Banka'} · {a.name}</option>)}
          </select>
          {collectionErrors.financeAccounts?<p role="alert">Hesaplar alınamadı.</p>:hydrated&&!wallets.length&&<p>Aktif bir TL hesabı gerekli.</p>}
          {isCash&&<div className="space-y-2 rounded-xl bg-muted/50 p-3">
            <label htmlFor="tender">Alınan nakit (TL)</label>
            <div className="flex gap-2">
              <Input id="tender" inputMode="decimal" placeholder="0,00" maxLength={16} value={cash} onChange={e=>setCash(e.target.value)}/>
              <Button variant="outline" disabled={!items.length} onClick={()=>setCash((gross/BigInt(100)).toString()+','+(gross%BigInt(100)).toString().padStart(2,'0'))}>Tam tutar</Button>
            </div>
            <div className="flex flex-wrap gap-1">{[50,100,200,500,1000].map(n=><Button key={n} size="sm" variant="outline" disabled={!items.length} onClick={()=>setCash(String(n))}>{n} ₺</Button>)}</div>
            {difference!==null?<p aria-live="polite" className={'flex justify-between font-semibold '+(difference<0?'text-destructive':'text-teal-700 dark:text-teal-300')}>
              {difference<0?'Eksik tutar':'Para üstü'}<span>{lira(difference<0?-difference:difference)}</span></p>
              :cash&&<p className="text-destructive">Tutarı en fazla iki ondalıkla girin.</p>}
          </div>}
        </fieldset>
        {uncertain&&<p role="alert">Sonuç doğrulanamadı. Sayfayı yenilemeden aynı işlem koduyla tekrar deneyin.</p>}
        <Button ref={checkout} className="h-12 w-full" disabled={busy||scanning||(!uncertain&&!valid)} onClick={pay}>
          {busy?'İşleniyor…':uncertain?'Aynı işlemi tekrar dene':'Tahsilatı kaydet'}
        </Button>
        <p className="text-xs text-muted-foreground">Yalnızca alınmış ödemeyi kaydeder. Karttan para çekilmez ve resmî e-belge gönderilmez. Satış deposu kayıt anında kontrol edilir.</p>
      </section>
    </div>
  </div>
}
