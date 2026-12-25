'use client'

import {useEffect,useRef,useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {LogOut,RefreshCw,Plus,Trash2} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {useAuth} from '@/hooks/use-auth'
import {api} from '@/lib/api/client'
import {duties,roleLabels,type StaffRole} from '@/lib/roles'
import {quote,totals,type Terms} from '@/lib/trade'
import {counterPageSize,type Vehicle} from '@/lib/auto-parts'
import {istanbulDate} from '@/lib/data/follow-up'

type Choice={id:string;name:string}
type Item=Choice&{sku:string;stock:number;unit:string;shelf?:string;terms:Terms;list:number;tax:number;
  partRevision:string|null;vehicles:(Vehicle&{index:number})[]}
type Line=Item&{count:number;vehicleIndex?:number}
type Job={id:string;customer:string;date:string;revision:number;stage?:'ready'|'shipped';balance?:number;
  lines?:{name:string;sku?:string;shelf?:string;quantity:number}[]}
type Work={customers?:Choice[];accounts?:Choice[];jobs?:Job[];more?:boolean}
const currency=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'})
const money=(n:number)=>currency.format(n/100)
const panel='min-w-0 space-y-4 rounded-2xl border bg-card p-5 shadow-sm'
const field='w-full rounded-lg border bg-background p-2 text-sm'
const price=(p:Item,n:number)=>quote(p.id,p.list,p.tax,p.terms,n,'base')

export function StaffDesk({role}:{role:StaffRole}){
  const {currentUser,logout}=useAuth()
  const cache=useQueryClient()
  const [query,setQuery]=useState('')
  const [term,setTerm]=useState('')
  const [customer,setCustomer]=useState('')
  const [page,setPage]=useState(0)
  const [cart,setCart]=useState<Line[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const pending=useRef(false)
  const retry=useRef({key:'',id:''})
  const counter=role==='counter'
  useEffect(()=>{
    const timer=setTimeout(()=>setTerm(query),250)
    return ()=>clearTimeout(timer)
  },[query])
  const work=useQuery({
    queryKey:['staff',role,currentUser?.id,counter?'':term],
    queryFn:({signal})=>api.get<Work>('/wholesale/work?q='+encodeURIComponent(counter?'':term),signal),
    retry:false,refetchInterval:counter?false:30000,
  })
  const lookup=useQuery({
    queryKey:['staff','lookup',currentUser?.id,customer,term,page],
    enabled:counter&&!!customer&&query===term,retry:false,gcTime:15000,
    queryFn:({signal})=>api.post<{items:Item[];total:number}>('/wholesale/lookup',{customerId:customer,search:term,page},signal)
  })
  const items=cart.map(p=>({...price(p,p.count),partRevision:p.partRevision,vehicleIndex:p.vehicleIndex}))
  const total=totals(items).gross
  async function save(body:Record<string,unknown>,summary:string){
    if(pending.current||!confirm(summary)) return
    pending.current=true;setBusy(true);setMessage('')
    const key=JSON.stringify(body)
    if(retry.current.key!==key) retry.current={key,id:crypto.randomUUID()}
    try {
      const result=await api.post<{id:string}>('/wholesale',{...body,requestId:retry.current.id})
      retry.current={key:'',id:''}
      setMessage(result.id+' · '+(counter?'Satış kaydedildi. Tahsilat kasada yapılır.':'İşlem kaydedildi.'))
      setCart([]);setCustomer('');setQuery('');setPage(0)
    }catch(error){
      toast.error(error instanceof Error?error.message:'Kayıt doğrulanamadı.')
    }finally{
      await cache.invalidateQueries({queryKey:['staff']})
      pending.current=false;setBusy(false)
    }
  }
  return <main className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-950 p-6 text-white">
      <div><p className="text-xs font-semibold tracking-widest text-teal-300">HEVRENIX · OTO YEDEK PARÇA</p>
        <h1 className="mt-2 text-2xl font-semibold">{roleLabels[role]}</h1>
        <p className="mt-1 text-sm text-slate-300">{currentUser?.name} · {duties[role]}</p></div>
      <Button variant="secondary" disabled={busy} onClick={()=>void logout()}><LogOut/>Çıkış yap</Button>
    </header>
    {message&&<p role="status" className="rounded-xl bg-teal-500/10 p-4 font-medium">{message}</p>}
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="flex flex-wrap gap-2">
        {counter&&<select className={field+' md:w-72'} aria-label="Müşteri" value={customer} disabled={!!cart.length}
          onChange={e=>{setCustomer(e.target.value);setPage(0);setMessage('')}}>
          <option value="">Müşteri seçin</option>
          {work.data?.customers?.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</select>}
        <Input className="min-w-48 flex-1" aria-label="Ara" maxLength={100} value={query}
          placeholder={counter?'OEM, barkod, araç veya parça adı':'Müşteri veya belge numarası'}
          onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
        <Button variant="outline" onClick={()=>void cache.invalidateQueries({queryKey:['staff']})}><RefreshCw/>Yenile</Button>
      </div>
      {(work.isError||lookup.isError)&&<p role="alert" className="text-destructive">Kayıtlar alınamadı. Yenile düğmesini kullanın.</p>}
      {(work.isLoading||lookup.isLoading||query!==term)&&<p>Aranıyor…</p>}
      {counter?<div className="grid items-start gap-5 lg:grid-cols-[1.2fr_1fr]">
        <section className={panel}><h2 className="font-semibold">Parçalar · KDV hariç</h2>
          {!customer&&<p className="text-sm text-muted-foreground">Uygulanacak fiyatları görmek için müşteri seçin.</p>}
          {query===term&&lookup.data&&<>
            <p className="text-sm text-muted-foreground">{lookup.data.total} sonuç · Araç uyumunu satıştan önce doğrulayın.</p>
            <div className="max-h-[58vh] divide-y overflow-auto">{lookup.data.items.map(p=>{
              const count=cart.find(l=>l.id===p.id)?.count??0
              return <div key={p.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <div className="min-w-40 flex-1 break-words"><strong>{p.name}</strong>
                  <p className="text-muted-foreground">{p.sku} · {p.stock} {p.unit} {p.shelf&&' · Raf '+p.shelf}</p></div>
                <span>{money(price(p,count+1).price)}</span>
                <Button aria-label={p.sku+' ekle'} size="icon" disabled={count+1>p.stock||!price(p,count+1).price||!count&&cart.length>=500}
                  onClick={()=>setCart(count?cart.map(l=>l.id===p.id?{...l,count:count+1}:l):[...cart,{...p,count:1}])}><Plus/></Button>
              </div>
            })}</div>
            <div className="flex justify-between"><Button variant="outline" disabled={!page} onClick={()=>setPage(page-1)}>Önceki</Button>
              <Button variant="outline" disabled={(page+1)*counterPageSize>=lookup.data.total} onClick={()=>setPage(page+1)}>Sonraki</Button></div>
          </>}
        </section>
        <section className={panel}><h2 className="font-semibold">Sepet · {cart.length} kalem</h2>
          {cart.map((p,i)=><div key={p.id} className="space-y-2 border-b pb-3 text-sm">
            <p>{p.name} · {p.sku}</p>
            <div className="flex items-center gap-3">
              <Input className="w-24" aria-label={p.sku+' miktarı'} type="number" value={p.count||''} min={1} max={p.stock}
                onChange={e=>setCart(cart.map(l=>l.id===p.id?{...l,count:Math.max(0,Math.min(999999999,Math.floor(Number(e.target.value)||0)))}:l))}/>
              <span className="flex-1">× {money(items[i].price)} · KDV %{p.tax/100}</span>
              <Button variant="ghost" aria-label={p.sku+' çıkar'} onClick={()=>setCart(cart.filter(l=>l.id!==p.id))}><Trash2/></Button>
            </div>
            {p.count>p.stock&&<p className="text-destructive">Stok yetersiz</p>}
            {!!p.vehicles.length&&<select aria-label={p.sku+' araç kaydı'} className={field} value={p.vehicleIndex??''}
              onChange={e=>setCart(cart.map(l=>l.id===p.id?{...l,vehicleIndex:e.target.value===''?undefined:Number(e.target.value)}:l))}>
              <option value="">Araç seçilmedi</option>
              {p.vehicles.map(v=><option key={v.index} value={v.index}>{v.make} {v.model} · {v.engine} · {v.from}–{v.to} · {v.source}</option>)}
            </select>}
          </div>)}
          <p className="flex justify-between font-semibold">KDV dahil <span>{money(total)}</span></p>
          <Button className="w-full" disabled={!total||cart.some((l,i)=>!l.count||l.count>l.stock||!items[i].price)}
            onClick={()=>void save({kind:'sale',customerId:customer,items,issueDate:istanbulDate(),dueDate:istanbulDate(),note:''},
              customer+' · '+money(total)+' · Stok düşecek ve müşteriye borç yazılacak. Satış onaylansın mı?')}>Satışı onayla</Button>
        </section>
      </div>:query===term&&<section className="grid items-start gap-4 md:grid-cols-2">
        {work.data?.more&&<p className="col-span-full">İlk 50 kayıt gösteriliyor. Arama ile daraltın.</p>}
        {work.data?.jobs?.length===0&&<p>Bekleyen işlem yok.</p>}
        {work.data?.jobs?.map(job=><form key={job.id+':'+job.revision} className={panel} onSubmit={e=>{
          e.preventDefault()
          const data=new FormData(e.currentTarget)
          const change={invoice:job.id,revision:job.revision}
          if(role==='cashier'){
            const amount=Math.round(Number(String(data.get('amount')).replace(',','.'))*100)
            if(!amount||amount>(job.balance??0)) return toast.error('Kalan borç sınırında bir tutar girin.')
            void save({...change,kind:'payment',amount,account:data.get('account')},job.customer+' · '+job.id+' · '+money(amount)+' tahsil edilsin mi?')
          }else void save({...change,kind:job.stage==='ready'?'ship':'deliver',note:data.get('note')},
            job.id+' · '+(job.stage==='ready'?'Sevk':'Teslim')+' onaylansın mı?')
        }}>
          <p className="text-xs text-muted-foreground">{job.id} · {job.date}</p>
          <h2 className="text-lg font-semibold">{job.customer}</h2>
          {role==='cashier'?<>
            <p>Kalan borç · <strong>{money(job.balance??0)}</strong></p>
            <select className={field} required name="account" aria-label="TL kasası"><option value="">TL kasası seçin</option>
              {work.data?.accounts?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <Input required aria-label="Tahsilat tutarı" name="amount" inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,2})?" placeholder="Tahsilat tutarı (TL)"/>
            <Button type="submit">Tahsilatı kaydet</Button>
          </>:<>
            {job.lines?.map((l,i)=><p key={i} className="border-b pb-2 text-sm"><strong>{l.quantity} × </strong>{l.name} {l.sku} {l.shelf&&' · Raf '+l.shelf}</p>)}
            <Input required maxLength={300} name="note" aria-label="İşlem notu" placeholder={job.stage==='ready'?'Kargo veya sevk bilgisi':'Teslim alan kişi'}/>
            <Button type="submit">{job.stage==='ready'?'Sevk et':'Teslim edildi'}</Button>
          </>}
        </form>)}
      </section>}
    </fieldset>
  </main>
}
