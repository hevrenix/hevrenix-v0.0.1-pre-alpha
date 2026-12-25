'use client'

import {useState, useEffect, useRef, useMemo} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'
import {CarFront, MapPin, X} from 'lucide-react'
import {api} from '@/lib/api/client'
import type {Product} from '@/lib/data/products'
import {blankPart, clearFilter, fits, key, offerCost, partSchema, type Part, type Filter, type Vehicle} from '@/lib/auto-parts'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'

const field='w-full min-w-0 rounded-lg border bg-background px-2 py-2 text-sm'
const tl=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'})
const compare=(a:string,b:string)=>a.localeCompare(b,'tr')
export function VehicleFilters({vehicles,f,set}:{vehicles:Vehicle[];f:Filter;set:(v:Filter)=>void}) {
  const {make,model}=f
  const options=useMemo(()=>{
    const list=(k:'make'|'model'|'engine')=>[...new Set(vehicles
    .filter(v=>fits(v,{...clearFilter,make:k==='make'?'':make,model:k==='engine'?model:''}))
    .map(v=>v[k]))].sort(compare).map(v=><option key={v}>{v}</option>)
    return {make:list('make'),model:list('model'),engine:list('engine')}
  },[vehicles,make,model])
  return <details className="rounded-xl border p-3 text-sm" open={!!(f.make||f.model||f.engine||f.year||f.group||f.stock||f.critical)||undefined}>
    <summary className="cursor-pointer font-medium">Araç ve stok filtreleri</summary>
    <div className="mt-3 grid grid-cols-2 gap-2">
      <select className={field} aria-label="Araç markası" value={f.make} onChange={e=>set({...f,make:e.target.value,model:'',engine:''})}>
        <option value="">Tüm markalar</option>{options.make}</select>
      <select className={field} aria-label="Araç modeli" value={f.model} onChange={e=>set({...f,model:e.target.value,engine:''})}>
        <option value="">Tüm modeller</option>{options.model}</select>
      <Input aria-label="Model yılı" placeholder="Model yılı" inputMode="numeric" value={f.year}
        onChange={e=>set({...f,year:e.target.value.replace(/\D/g,'').slice(0,4)})}/>
      <select className={field} aria-label="Motor seçimi" value={f.engine} onChange={e=>set({...f,engine:e.target.value})}>
        <option value="">Tüm motorlar</option>{options.engine}</select>
      <label><input type="checkbox" checked={f.stock} onChange={e=>set({...f,stock:e.target.checked})}/> Stokta olanlar</label>
      <label><input type="checkbox" checked={f.critical} onChange={e=>set({...f,critical:e.target.checked})}/> Kritik stok</label>
    </div>
    {f.group && <p className="mt-2">Muadil grubu · {f.group}</p>}
    <Button variant="link" size="sm" onClick={()=>set(clearFilter)}>Filtreleri temizle</Button>
  </details>
}

export function PartDetails({p,matched,showGroup,edit}:{p:Product;matched:Vehicle[];showGroup:()=>void;edit:()=>void}) {
  const part=p.part
  const first=matched[0]
  return <div className="w-full space-y-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      {part?.shelf && <span className="flex items-center gap-1 rounded bg-teal-600/10 px-2 py-1 font-semibold text-teal-700 dark:text-teal-300"><MapPin className="size-3"/>{part.shelf}</span>}
      {p.brand && <span>{p.brand}</span>}
      {part?.makerCode && <span>Üretici · {part.makerCode}</span>}
      {part?.oem.length ? <span className="break-all">OEM · {part.oem.join(' / ')}</span>:null}
      {p.stock<=p.reorderPoint && <span className="text-destructive">{p.stock<=0?'Stok yok':'Kritik stok'}</span>}
    </div>
    {first && <details><summary className="cursor-pointer text-muted-foreground">
      {first.make} {first.model} · {first.engine} · {first.from}–{first.to} {matched.length>1?' +'+(matched.length-1):''}
    </summary>{matched.map((v,i)=><p key={i} className="mt-1">{v.make} {v.model} · {v.engine} · {v.from}–{v.to} · Kaynak: {v.source}</p>)}</details>}
    <div className="flex flex-wrap gap-3">
      <button type="button" onClick={edit} className="font-medium text-primary underline underline-offset-4">{part?'Parça kartı':'Parça bilgisi ekle'}</button>
      {part?.group && <button type="button" onClick={showGroup} className="text-primary">Muadilleri göster · {part.group}</button>}
      {!!part?.warranty && <span>{part.warranty} ay garanti</span>}
    </div>
  </div>
}

export function PartEditor({p,close}:{p:Product;close:()=>void}) {
  const modal=useRef<HTMLDialogElement>(null)
  const [part,set]=useState<Part>(p.part??blankPart)
  const [revision]=useState(p.part?.revision??null)
  const [codes,setCodes]=useState(part.oem.join(', '))
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const cache=useQueryClient()
  useEffect(()=>{modal.current?.showModal()},[])
  async function save() {
    const oem=codes.split(/[,;\n]/).map(code=>code.trim()).filter(Boolean)
    if (new Set(oem.map(key)).size!==oem.length || oem.some(c=>!key(c))) return setError('OEM numaralarını kontrol edin. Aynı kodu bir kez yazın.')
    const result=partSchema.safeParse({...part,oem})
    if (!result.success) return setError('Araç bilgilerini, yıl aralığını, kaynak ve teklif tutarlarını kontrol edin.')
    setBusy(true)
    try {
      await api.put('/products/'+encodeURIComponent(p.id)+'/part',{part:result.data,revision})
      await cache.invalidateQueries({queryKey:['products']})
      toast.success('Parça bilgileri kaydedildi.')
      close()
    } catch(e) {setError(e instanceof Error?e.message:'Kayıt tamamlanamadı.'); setBusy(false)}
  }
  return <dialog ref={modal} aria-label="Parça kartı" className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,700px)] overflow-y-auto rounded-2xl border bg-card text-foreground shadow-xl backdrop:bg-black/55"
    onCancel={e=>{e.preventDefault();if(!busy) close()}}>
    <form onSubmit={e=>{e.preventDefault();void save()}}>
    <fieldset disabled={busy} className="min-w-0 space-y-5 p-5 text-sm">
      <div className="flex items-center gap-3"><CarFront/><div className="flex-1"><h2 className="font-semibold">{p.name}</h2><span>{p.sku} · {p.brand}</span></div>
        <Button type="button" aria-label="Kartı kapat" variant="ghost" size="icon" onClick={close}><X/></Button></div>
      <label className="block">OEM numaraları<Input value={codes} placeholder="Birden fazla kodu virgülle ayırın" onChange={e=>setCodes(e.target.value)}/></label>
      <div className="grid grid-cols-2 gap-3">
        <label>Üretici kodu<Input value={part.makerCode} maxLength={90} onChange={e=>set({...part,makerCode:e.target.value})}/></label>
        <label>Raf / göz<Input value={part.shelf} maxLength={50} placeholder="A-03-02" onChange={e=>set({...part,shelf:e.target.value})}/></label>
        <label>Muadil grubu<Input value={part.group} maxLength={80} onChange={e=>set({...part,group:e.target.value})}/></label>
        <label>Garanti (ay)<Input type="number" min={0} max={240} value={part.warranty||''} onChange={e=>set({...part,warranty:Number(e.target.value)})}/></label>
      </div>
      <p className="text-xs text-muted-foreground">Yalnızca eşdeğerliğini kontrol ettiğiniz parçalara aynı grup kodunu verin. OEM benzerliği tek başına uyum kanıtı değildir.</p>
      <h3 className="font-semibold">Araç uyum kayıtları</h3>
      {part.vehicles.map((v,i)=>{
        const change=(patch:Partial<Vehicle>)=>set({...part,vehicles:part.vehicles.map((r,n)=>n===i?{...r,...patch}:r)})
        return <div key={i} className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-3 sm:grid-cols-3">
          {([['make','Marka'],['model','Model'],['engine','Motor / motor kodu'],['source','Katalog kaynağı']] as const).map(([k,title])=>
            <label key={k}>{title}<Input required maxLength={90} value={v[k]} onChange={e=>change({[k]:e.target.value})}/></label>)}
          {(['from','to'] as const).map(k=><label key={k}>{k==='from'?'İlk yıl':'Son yıl'}<Input type="number" required min={k==='to'?v.from||1900:1900} max={2100} value={v[k]||''} onChange={e=>change({[k]:Number(e.target.value)})}/></label>)}
          <Button type="button" variant="outline" onClick={()=>set({...part,vehicles:part.vehicles.filter((_,n)=>n!==i)})}>Satırı kaldır</Button>
        </div>
      })}
      <Button type="button" variant="outline" onClick={()=>set({...part,vehicles:[...part.vehicles,{make:'',model:'',engine:'',source:'',from:0,to:0}]})}>Araç ekle</Button>
      <h3 className="font-semibold">Tedarikçi teklifleri</h3>
      <p className="text-xs text-muted-foreground">Aynı temel birim ve vergi koşuluyla karşılaştırın. Kuru elle girin. Teklifler satış fiyatını değiştirmez.</p>
      {part.offers.map((o,i)=>{
        const change=(patch:Partial<typeof o>)=>set({...part,offers:part.offers.map((r,n)=>n===i?{...r,...patch}:r)})
        return <div key={i} className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-3 sm:grid-cols-3">
          <label>Tedarikçi<Input required value={o.supplier} maxLength={90} onChange={e=>change({supplier:e.target.value})}/></label>
          <label>Teklif tarihi<Input type="date" value={o.date} required onChange={e=>change({date:e.target.value})}/></label>
          <label>Para birimi<select className={field} value={o.currency} onChange={e=>change({currency:e.target.value as typeof o.currency,rate:e.target.value==='TRY'?1:0})}>
            <option>TRY</option><option>EUR</option><option>USD</option></select></label>
          <label>Birim fiyat<Input type="number" required step="0.01" min="0.01" value={o.price||''} onChange={e=>change({price:Number(e.target.value)})}/></label>
          <label>Kur<Input type="number" disabled={o.currency==='TRY'} required min="0.0001" step="0.0001" value={o.rate||''} onChange={e=>change({rate:Number(e.target.value)})}/></label>
          <div>{tl.format(offerCost(o))}<Button type="button" variant="ghost" onClick={()=>set({...part,offers:part.offers.filter((_,n)=>n!==i)})}>Kaldır</Button></div>
        </div>
      })}
      {part.offers.length>1 && <ol>{[...part.offers].sort((a,b)=>offerCost(a)-offerCost(b)).map((o,i)=><li key={i}>{i+1}. {o.supplier} · {tl.format(offerCost(o))} · {o.date}</li>)}</ol>}
      <Button type="button" variant="outline" onClick={()=>set({...part,offers:[...part.offers,{supplier:'',date:'',rate:1,price:0,currency:'TRY'}]})}>Teklif ekle</Button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="ghost" onClick={close}>Vazgeç</Button>
        <Button type="submit">{busy?'Kaydediliyor…':'Parça kartını kaydet'}</Button></div>
    </fieldset></form>
  </dialog>
}
