'use client'

import {useEffect,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {CarFront,Plus} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {api} from '@/lib/api/client'
import {vehicleSchema,type CustomerVehicle} from '@/lib/customer-vehicles'
import type {Invoice} from '@/lib/data/invoices'
import {openClaims,warrantyEnd} from '@/lib/trade'

type Props={
  customers:{id:string;name:string}[]
  account:string
  invoices:Invoice[]
  selected:CustomerVehicle|null
  select:(v:CustomerVehicle|null)=>void
  show:(id:string)=>void
  saving:(value:boolean)=>void
}
const empty={plate:'',vin:'',make:'',model:'',year:'',engine:''}
const labels={plate:'Plaka',vin:'Şasi no (VIN)',make:'Marka',model:'Model',year:'Model yılı',engine:'Motor'}
const date=(s:string)=>s.split('-').reverse().join('.')
const mask=(s:string)=>s?'•••• '+s.slice(-6):''

export function Garage({account,customers,invoices,selected,select,show,saving}:Props){
  const [open,setOpen]=useState(false)
  const [query,setQuery]=useState('')
  const [term,setTerm]=useState('')
  const [form,setForm]=useState<typeof empty|null>(null)
  const [editing,setEditing]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{setForm(null);setQuery('');setTerm('');setError('')},[account])
  useEffect(()=>{
    const timer=setTimeout(()=>setTerm(query),250)
    return ()=>clearTimeout(timer)
  },[query])
  const list=useQuery({
    queryKey:['vehicles',account,term],enabled:open&&!form&&!!(account||term.trim()),
    queryFn:({signal})=>api.post<{rows:CustomerVehicle[];more:boolean}>('/vehicles/search',{customerId:account,term},signal),
    retry:false,gcTime:0,
  })
  const history=selected?invoices.filter(i=>i.status!=='cancelled'&&i.currentAccountId===account&&i.wholesale?.customerVehicle?.id===selected.id)
    .sort((a,b)=>b.issueDate.localeCompare(a.issueDate)||b.id.localeCompare(a.id)):[]
  function start(v?:CustomerVehicle){
    setEditing(!!v);setError('')
    setForm(v?{plate:v.plate,vin:v.vin,make:v.make,model:v.model,year:String(v.year),engine:v.engine}:empty)
  }
  async function save(){
    if(!form||busy) return
    const data=vehicleSchema.safeParse({...form,year:Number(form.year),customerId:account})
    if(!data.success){
      setError('Plaka veya 17 karakterlik VIN girin. Marka, model, motor ve 1900–2100 arasında model yılı gereklidir.')
      return
    }
    if(editing&&selected&&!confirm('Aynı aracın bilgilerini güncelliyorsunuz. Önceki satışlar bu araca bağlı kalacak. Devam edilsin mi?')) return
    setBusy(true);saving(true);setError('')
    try{
      const saved=await api.post<CustomerVehicle>('/vehicles/save',{vehicle:data.data,
        previous:editing&&selected?{id:selected.id,revision:selected.revision}:undefined})
      setForm(null);setTerm('');setQuery('');select(saved)
    }catch(e){setError(e instanceof Error?e.message:'Araç kaydedilemedi.')}
    finally{setBusy(false);saving(false)}
  }
  return <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-4 text-sm shadow-sm">
    <div className="flex flex-wrap items-center gap-3">
      <CarFront className="size-5 text-teal-600"/>
      <div className="min-w-0 flex-1 break-words"><strong>{selected?
        [selected.plate||mask(selected.vin),selected.make,selected.model,selected.year,selected.engine].join(' · '):'Araç ve parça geçmişi'}</strong>
        <p className="text-xs text-muted-foreground">{selected?'Onaylı satış bu araca bağlanacak. Parça uyumunu ayrıca kontrol edin.':'Plaka veya şasi numarasıyla işletme kayıtlarında arayın.'}</p>
      </div>
      {selected&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>{setForm(null);select(null)}}>Seçimi kaldır</Button>}
      <Button size="sm" variant="outline" aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}>{open?'Kapat':selected?'Geçmişi aç':'Araç bul'}</Button>
    </div>
    {open&&<fieldset disabled={busy} className="min-w-0 space-y-3 border-t pt-3">
      {form?<form className="space-y-3" onSubmit={e=>{e.preventDefault();void save()}}>
        <h3 className="font-medium">{editing?'Araç bilgilerini düzenle':'Yeni müşteri aracı'}</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(labels) as (keyof typeof empty)[]).map(k=><label key={k}>{labels[k]}
            <Input value={form[k]} maxLength={k==='year'?4:k==='plate'||k==='vin'?40:90}
              required={k!=='vin'&&k!=='plate'} inputMode={k==='year'?'numeric':'text'}
              onChange={e=>setForm({...form,[k]:e.target.value})}/>
          </label>)}
        </div>
        <p className="text-xs text-muted-foreground">Plaka veya şasi numarasından biri yeterli. VIN girişi harici katalog sorgusu yapmaz.</p>
        {error&&<p role="alert" className="text-destructive">{error}</p>}
        <Button type="submit">Aracı kaydet</Button> <Button type="button" variant="ghost" onClick={()=>setForm(null)}>Vazgeç</Button>
      </form>:<>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="min-w-44 flex-1" aria-label="Plaka veya şasi ara" maxLength={40} value={query}
            placeholder={account?'Müşteri araçlarında plaka veya şasi ara':'Tüm müşterilerde plaka veya şasi ara'}
            onChange={e=>setQuery(e.target.value)}/>
          {account&&<Button variant="outline" onClick={()=>start()}><Plus/>Yeni araç</Button>}
          {selected&&<Button variant="outline" onClick={()=>start(selected)}>Aracı düzenle</Button>}
        </div>
        {!account&&!term&&<p>Yeni kayıt için önce müşteri seçin.</p>}
        {list.isError&&<p role="alert">Arama yapılamadı. Plaka veya şasi numarasını kontrol edin. <button type="button" onClick={()=>void list.refetch()}>Tekrar dene</button></p>}
        {query!==term||list.isLoading?<p>Aranıyor…</p>:list.data&&<div className="max-h-48 divide-y overflow-auto">
          {!list.data.rows.length&&<p>Araç bulunamadı.</p>}
          {list.data.rows.map(v=>{
            const buyer=customers.find(c=>c.id===v.customerId)
            return <button key={v.id} type="button" disabled={!buyer} className="flex w-full flex-wrap justify-between gap-2 py-3 text-left hover:text-primary"
              onClick={()=>{select(v);setTerm('');setQuery('')}}>
              <span><strong>{v.plate||'Plaka yok'}</strong> {mask(v.vin)} · {v.make} {v.model} {v.year} · {v.engine}</span>
              <span>{buyer?.name??'Pasif müşteri'} · {selected?.id===v.id?'Seçili':'Seç'}</span>
            </button>
          })}
          {list.data.more&&<p>İlk 50 araç gösteriliyor. Aramayı daraltın.</p>}
        </div>}
        {selected&&<div className="space-y-2 rounded-xl bg-muted/50 p-3">
          <h3 className="font-semibold">Araç geçmişi · {history.length} satış</h3>
          {!history.length&&<p>Bu araca bağlı onaylı toptan satış bulunmuyor.</p>}
          <div className="max-h-64 divide-y overflow-auto">{history.map(i=>{
            const s=i.wholesale!
            return <div className="space-y-1 py-2" key={i.id}>
              <button type="button" className="font-medium text-primary underline" onClick={()=>show(i.id)}>{date(i.issueDate)} · {i.id} · Satışa git</button>
              {s.items.map(item=>{
                const end=warrantyEnd(i.issueDate,item.part?.warranty)
                return <p className="break-words" key={item.id}>
                  {item.part?.sku??item.id} · {i.lines.find(l=>l.productId===item.id)?.product} × {item.quantity}
                  {!!item.part?.oem.length&&' · OEM '+item.part.oem.join(' / ')}
                  {!!s.returned[item.id]&&' · İade '+s.returned[item.id]}
                  {!!s.damaged?.[item.id]&&' · Hasarlı '+s.damaged[item.id]}
                  {end&&' · Tahmini garanti bitişi '+date(end)}
                </p>
              })}
              {!!openClaims(s).length&&<p>Açık inceleme · {openClaims(s).length}</p>}
            </div>
          })}</div>
        </div>}
      </>}
    </fieldset>}
  </section>
}
