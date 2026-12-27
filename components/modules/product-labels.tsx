'use client'

import {useMemo,useRef,useState} from 'react'
import {Printer,ScanBarcode} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog'
import type {Product} from '@/lib/data/products'
import {conflicts,encodeLabel,formats,labelLimit,labelPages,type Format} from '@/lib/labels'
import {lira} from '@/lib/journal'
import {retailTotals} from '@/lib/retail'
import {searchText} from './product-filter'

type Props={products:Product[];catalog:Product[]}
type Entry={product:Product;code:string;barcode:ReturnType<typeof encodeLabel>;count:number}
const select='mt-1 h-10 w-full rounded-lg border bg-background px-2 text-sm'

function Label({entry,format,price,shelf}:{entry:Entry;format:Format;price:boolean;shelf:boolean}){
  const {product:p,barcode,code}=entry
  if(!barcode.path) return null
  const w=formats[format].width*10,h=formats[format].height*10
  const amount=lira(retailTotals([{price:p.salePrice,tax:p.taxRate,quantity:1}]).gross)
  const title=[p.brand,p.name].filter(Boolean).join(' · ')
  const width=price?w-255:w-40
  const second=shelf?'RAF '+p.part?.shelf:p.sku
  return <svg viewBox={'0 0 '+w+' '+h} xmlns="http://www.w3.org/2000/svg" aria-label={'Etiket '+code}
    role="img" style={{background:'white',display:'block',width:'100%',height:'auto',fontFamily:'Arial, sans-serif',fill:'black'}}>
    <text x="20" y="43" fontSize="30" fontWeight="700" textLength={Math.min(w-40,title.length*18)} lengthAdjust="spacingAndGlyphs">
      {title.length>38?title.slice(0,37)+'…':title}
    </text>
    <text x="20" y="92" fontSize={shelf?42:28} fontWeight="700" textLength={Math.min(width,second.length*(shelf?25:17))} lengthAdjust="spacingAndGlyphs">{second}</text>
    {price&&<>
      <text x={w-20} y="88" textAnchor="end" fontSize="38" fontWeight="700" textLength={Math.min(205,amount.length*21)} lengthAdjust="spacingAndGlyphs">{amount}</text>
      <text x={w-20} y="111" textAnchor="end" fontSize="18">KDV DAHİL</text>
    </>}
    <svg x={20} y={122} width={w-40} height={h-179} viewBox={'0 0 '+barcode.modules+' 1'} preserveAspectRatio="none">
      <path d={barcode.path}/>
    </svg>
    <text x={w/2} y={h-20} fontFamily="monospace" fontSize="28" textAnchor="middle" xmlSpace="preserve"
      textLength={Math.min(w-40,code.length*18)} lengthAdjust="spacingAndGlyphs">{code}</text>
  </svg>
}

export function ProductLabels(props:Props){
  const [open,setOpen]=useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button variant="outline" onClick={()=>setOpen(true)}><ScanBarcode/>Etiket yazdır</Button>
    {open&&<LabelEditor {...props}/>}
  </Dialog>
}

function LabelEditor({products,catalog}:Props){
  const [query,setQuery]=useState('')
  const [format,setFormat]=useState<Format>('a4')
  const [shelf,setShelf]=useState(false)
  const [price,setPrice]=useState(true)
  const [sku,setSku]=useState(false)
  const [skip,setSkip]=useState(0)
  const [selection,setSelection]=useState<Record<string,number>>({})
  const frame=useRef<HTMLIFrameElement>(null)
  const previews=useRef<HTMLDivElement>(null)
  const duplicates=useMemo(()=>conflicts(catalog),[catalog])
  const active=useMemo(()=>products.filter(p=>p.status==='active'),[products])
  const hits=useMemo(()=>{
    const term=searchText(query)
    return term?active.filter(p=>searchText([p.name,p.brand,p.sku,p.barcode,p.part?.shelf,...p.part?.oem??[]].join(' ')).includes(term)):active
  },[active,query])
  const entries=useMemo(()=>active.filter(p=>Object.hasOwn(selection,p.id)).map(product=>{
    const code=sku?product.sku:product.barcode||product.sku
    return {product,code,barcode:encodeLabel(code,format,duplicates),count:selection[product.id]}
  }),[active,selection,format,sku,duplicates])
  const total=entries.reduce((sum,e)=>sum+e.count,0)
  const pages=labelPages(entries.map(e=>e.count),format,skip)
  const issues=entries.flatMap(e=>{
    const error=e.barcode.error||(shelf&&!e.product.part?.shelf?'Raf bilgisi eksik.':price&&!e.product.salePrice?'Satış fiyatı eksik.':null)
    return error?[e.product.sku+' · '+error]:[]
  })
  if(entries.length!==Object.keys(selection).length) issues.push('Seçili ürünlerden biri artık aktif değil. Seçimi temizleyin.')
  if(total>labelLimit) issues.push('Tek baskıda en fazla '+labelLimit+' etiket hazırlayın.')
  if(entries.some(e=>!Number.isInteger(e.count)||e.count<1)) issues.push('Her ürün için pozitif bir tam sayı girin.')
  function toggle(id:string){
    const next={...selection}
    if(Object.hasOwn(next,id)) delete next[id]
    else next[id]=1
    setSelection(next)
  }
  function print(trigger:HTMLButtonElement){
    const doc=frame.current?.contentDocument,win=frame.current?.contentWindow
    const labels=previews.current?.children
    if(!doc||!win||!labels||issues.length||!pages.length) return toast.error('Baskı önizlemesi hazır değil.')
    const {width,height}=formats[format]
    const a4=format==='a4'
    const style=doc.createElement('style')
    style.textContent='@page{size:'+(a4?'210mm 297mm':'50mm 30mm')+';margin:0}'+
      '*{box-sizing:border-box}html,body{margin:0;padding:0;background:white}'+
      'section{display:grid;break-inside:avoid;grid-template-columns:repeat('+(a4?3:1)+','+width+'mm);grid-auto-rows:'+height+'mm;'+
      (a4?'padding:5.5mm 7mm;gap:2mm;':'')+'}section+section{break-before:page}'+
      'section>div{width:'+width+'mm;height:'+height+'mm;overflow:hidden}'
    doc.head.replaceChildren(style)
    doc.title='HEVRENIX Etiket'
    const fragment=doc.createDocumentFragment()
    for(const page of pages){
      const sheet=doc.createElement('section')
      for(const i of page){
        const cell=doc.createElement('div')
        if(i>=0){
          const svg=labels.item(i)?.querySelector('svg')
          if(!svg) return toast.error('Etiket oluşturulamadı.')
          cell.append(doc.importNode(svg,true))
        }
        sheet.append(cell)
      }
      fragment.append(sheet)
    }
    doc.body.replaceChildren(fragment)
    win.print()
    trigger.focus()
  }
  const visible=hits.slice(0,100)
  return <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
    <DialogHeader>
      <DialogTitle>Barkod ve raf etiketleri</DialogTitle>
      <DialogDescription>Filtredeki aktif ürünleri seçin. Baskı stok miktarını değiştirmez.</DialogDescription>
    </DialogHeader>
    <div className="grid min-w-0 gap-5 md:grid-cols-2">
      <div className="min-w-0 space-y-3">
        <Input aria-label="Etiket için ürün ara" placeholder="Ürün, barkod, SKU, OEM veya raf" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>{hits.length} sonuç · {entries.length} seçili</span>
          <Button variant="outline" size="sm" disabled={!hits.length||hits.length>labelLimit} onClick={()=>{
            const next={...selection}
            for(const p of hits) next[p.id]??=1
            if(Object.keys(next).length>labelLimit) return toast.error('Önce seçimi daraltın.')
            setSelection(next)
          }}>Sonuçları seç</Button>
          <Button variant="ghost" size="sm" onClick={()=>setSelection({})}>Temizle</Button>
        </div>
        <div className="max-h-64 divide-y overflow-auto rounded-xl border">
          {visible.map(p=><div key={p.id} className="flex items-center gap-2 p-3">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
              <input type="checkbox" className="size-4 shrink-0" aria-label={p.sku+' seç'} checked={Object.hasOwn(selection,p.id)}
                disabled={entries.length>=labelLimit&&!Object.hasOwn(selection,p.id)} onChange={()=>toggle(p.id)}/>
              <span className="min-w-0"><strong className="block truncate">{p.name}</strong>
                <span className="block truncate text-xs text-muted-foreground">{p.sku} · {p.barcode||'SKU kullanılacak'} {p.part?.shelf&&' · '+p.part.shelf}</span></span>
            </label>
            {Object.hasOwn(selection,p.id)&&<Input aria-label={p.sku+' etiket adedi'} className="w-20" type="number" min={1} max={labelLimit}
              value={selection[p.id]||''} onChange={e=>setSelection({...selection,[p.id]:Number(e.target.value)})}/>}
          </div>)}
          {!visible.length&&<p className="p-4">Uygun ürün bulunamadı.</p>}
          {hits.length>100&&<p className="p-3 text-xs">İlk 100 ürün gösteriliyor. Aramayı daraltın.</p>}
        </div>
        <label className="block">Kâğıt düzeni<select className={select} value={format} onChange={e=>{setFormat(e.target.value as Format);setSkip(0)}}>
          {Object.entries(formats).map(([k,v])=><option key={k} value={k}>{v.name}</option>)}
        </select></label>
        {format==='a4'&&<label className="flex items-center justify-between">İlk sayfadaki başlangıç gözü
          <select aria-label="Başlangıç gözü" className="rounded-lg border bg-background p-2" value={skip} onChange={e=>setSkip(Number(e.target.value))}>
            {Array.from({length:24},(_,i)=><option value={i} key={i}>{i+1}</option>)}
          </select></label>}
        <div className="flex flex-wrap gap-3 text-sm">
          <label><input type="checkbox" checked={shelf} onChange={e=>setShelf(e.target.checked)}/> Raf etiketi</label>
          <label><input type="checkbox" checked={price} onChange={e=>setPrice(e.target.checked)}/> Fiyat göster</label>
          <label><input type="checkbox" checked={sku} onChange={e=>setSku(e.target.checked)}/> SKU kullan</label>
        </div>
      </div>
      <div className="min-w-0 space-y-3 rounded-xl bg-muted/50 p-4">
        <div className="flex justify-between gap-2 font-medium"><h3>Önizleme</h3><span>{total} etiket · {pages.length} {format==='a4'?'sayfa':'baskı'}</span></div>
        {!!issues.length&&<div role="alert" className="max-h-24 overflow-auto text-destructive">{issues.map((err,i)=><p key={i}>{err}</p>)}</div>}
        {!entries.length&&<div className="grid min-h-40 place-items-center rounded-lg border border-dashed p-4 text-center text-muted-foreground">Önizleme için bir ürün seçin.</div>}
        {!issues.length&&<div ref={previews} className="max-h-80 space-y-4 overflow-auto">
          {entries.map(e=><div key={e.product.id}>
            <p className="mb-1 text-xs text-muted-foreground">{e.product.sku} · {e.count} adet</p>
            <Label entry={e} format={format} shelf={shelf} price={price}/>
          </div>)}
        </div>}
        <p className="text-xs leading-relaxed text-muted-foreground">Code 128 · Yazıcıda gerçek boyut (%100), kenar boşluğu yok ve üst/alt bilgiler kapalı olmalı.
          {format==='a4'?' 3 sütun × 8 satır, 2 mm aralık. İlk baskıyı düz kâğıtta deneyin.':' Yazıcıda 50 × 30 mm kâğıt seçin.'}</p>
        <Button className="w-full" disabled={!pages.length||!!issues.length} onClick={e=>print(e.currentTarget)}><Printer/>Yazdır</Button>
      </div>
    </div>
    <iframe ref={frame} title="Etiket baskısı" aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0"/>
  </DialogContent>
}
