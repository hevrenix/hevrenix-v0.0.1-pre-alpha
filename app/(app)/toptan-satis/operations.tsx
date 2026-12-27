'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Invoice } from '@/lib/data/invoices'
import type { Product } from '@/lib/data/products'
import { parseAmount, lira } from '@/lib/journal'
import { availableToReturn,openClaims,returnPreview, standard, type Terms, type TradeData } from '@/lib/trade'
import {Warranty} from './warranty'

const card = 'space-y-4 rounded-2xl border bg-card p-5 shadow-sm'
const field = 'h-10 w-full rounded-lg border bg-background px-2 text-sm text-foreground'
const amount = (cents:number) => lira(BigInt(cents))
const stages = {ready:'Hazırlanıyor', shipped:'Yolda', delivered:'Teslim edildi'}
const actions = {payment:'Tahsilat',return:'İade',ship:'Sevk',deliver:'Teslim',claim:'İnceleme',supplier:'Tedarikçiye gönderim',release:'Müşteriye teslim'}
type Props = { busy:boolean; run:(body:Record<string,unknown>)=>Promise<boolean> }

export function PriceEditor({customerId,product,initial=standard,busy,run}:Props & {
  customerId:string; product:Product; initial?:Terms
}) {
  const [draft,setDraft] = useState(initial)
  const [price,setPrice] = useState(initial.special === null ? '' : String(initial.special/100))
  const special = price ? Number(parseAmount(price)) : null
  function input(label:string,key:'pack'|'box'|'minimum'|'dealer'|'volume',percent=false) {
    const scale=percent ? 100 : 1
    return <label>{label}<Input type="number" min={key==='pack'||key==='box'?1:0} max={percent?99.99:10000}
      step={1/scale} value={draft[key]/scale || ''} placeholder="0"
      onChange={e=>setDraft({...draft,[key]:Math.round(Number(e.target.value)*scale)})}/></label>
  }
  return <form className="space-y-3 rounded-xl bg-muted/60 p-4 text-sm" onSubmit={async e=>{
    e.preventDefault()
    await run({kind:'price',customerId,productId:product.id,terms:{...draft,special}})
  }}>
    <strong>{product.name} · {product.sku}</strong>
    <p>Bu müşteri için önce özel birim fiyatı, ardından bayi ve miktar indirimleri uygulanır.</p>
    <div className="grid grid-cols-2 gap-3">
      <label>Özel fiyat (₺, KDV hariç)<Input inputMode="decimal" value={price} placeholder={'Liste '+product.salePrice}
        onChange={e=>setPrice(e.target.value)}/></label>
      {input('Bayi indirimi (%)','dealer',true)}
      {input('Paketteki '+product.unit,'pack')}
      {input('Kolideki paket','box')}
      {input('Alt sınır ('+product.unit+')','minimum')}
      {input('Miktar indirimi (%)','volume',true)}
    </div>
    <p>1 koli = {draft.pack*draft.box} {product.unit}. Liste fiyatına dönmek için özel fiyatı boşaltın.</p>
    <Button type="submit" disabled={busy || !draft.pack || !draft.box || special===0 || (!!draft.volume&&!draft.minimum)}>
      Koşulları kaydet
    </Button>
  </form>
}

function Order({sale,data,busy,run,initialClaim}:Props & {sale:Invoice;data:TradeData;initialClaim:string}) {
  const state = sale.wholesale!
  const [action,setAction]=useState<'payment'|'return'|'ship'|'deliver'>(
    state.received<state.gross?'payment':state.stage==='ready'?'ship':state.stage==='shipped'?'deliver':'return')
  const [account,setAccount]=useState('')
  const [value,setValue]=useState('')
  const [note,setNote]=useState('')
  const [product,setProduct]=useState('')
  const [qty,setQty]=useState(1)
  const due = state.gross-state.received
  const credit = action==='return' ? returnPreview(state,product,qty) : null
  const cash = Number(parseAmount(value))
  const needsAccount = action==='payment'||!!credit?.refund
  const disabled = busy || (needsAccount&&!account) || (action==='payment' ? !cash||cash>due : !note.trim()) ||
    (action==='return'&&!credit)
  return <div className="space-y-4 border-t pt-4 text-sm">
    <Link className="text-primary" href={'/faturalar/'+sale.id}>{sale.customer} · {sale.id} ↗</Link>
    <p>{state.gross ? stages[state.stage] : 'Tam iade'} · Vade {sale.dueDate.split('-').reverse().join('.')}</p>
    <div className="grid gap-2 sm:grid-cols-3">
      {Object.entries({'İade sonrası satış':state.gross,'Net tahsilat':state.received,'Kalan borç':due}).map(([name,n])=>
        <div key={name} className="rounded-lg bg-muted p-3">{name}<strong className="block text-lg">{amount(n)}</strong></div>)}
    </div>
    {state.items.map(item=><p key={item.id}>{sale.lines.find(l=>l.productId===item.id)?.product} · {item.count}
      {' '}{item.unit==='box'?'koli':item.unit==='pack'?'paket':'birim'} · {item.quantity} birim × {amount(item.price)}
      {' · İade '}{state.returned[item.id]??0}
      {item.part&&<span className="mt-1 block break-words rounded-lg bg-muted/50 p-3 text-xs">
        <strong>Satış anındaki kayıt</strong> · {[item.part.sku,item.part.brand,item.part.makerCode,...item.part.oem].filter(Boolean).join(' · ')}
        {item.part.shelf&&' · Raf '+item.part.shelf}{item.part.warranty>0&&' · '+item.part.warranty+' ay garanti'}
        <span className="mt-1 block">{item.part.vehicle?
          [item.part.vehicle.make,item.part.vehicle.model,item.part.vehicle.engine,item.part.vehicle.from+'–'+item.part.vehicle.to,item.part.vehicle.source].join(' · '):'Araç seçilmedi'}</span>
      </span>}</p>)}
    <Warranty key={initialClaim} initialClaim={initialClaim} sale={sale} data={data} busy={busy} run={run}/>
    {state.gross>0 && <form className="space-y-3" onSubmit={async e=>{
      e.preventDefault()
      if (disabled) return
      const detail = action==='payment'?amount(cash):credit?qty+' birim · Para iadesi '+amount(credit.refund):note
      if (!confirm(sale.id+' · '+actions[action]+' · '+detail+' kaydedilsin mi?')) return
      await run({kind:action,invoice:sale.id,revision:state.movements.length,note,
        ...(needsAccount?{account}:{}),...(action==='payment'?{amount:cash}:{}),
        ...(action==='return'?{productId:product,quantity:qty}:{})})
    }}>
      <select aria-label="Satış işlemi" className={field} value={action} onChange={e=>{
        setAction(e.target.value as typeof action); setNote('');setAccount('')
      }}>
        {due>0 && <option value="payment">Tahsilat</option>}
        {state.stage==='ready' && <option value="ship">Sevke çıkar</option>}
        {state.stage==='shipped' && <option value="deliver">Teslimi doğrula</option>}
        <option value="return">Satılabilir ürün iadesi</option>
      </select>
      {action==='payment' && <div className="flex gap-2">
        <Input aria-label="Tahsil edilen TL" placeholder="Tahsil edilen TL" inputMode="decimal" value={value} onChange={e=>setValue(e.target.value)}/>
        <Button type="button" variant="outline" onClick={()=>setValue((due/100).toFixed(2))}>Tamamı</Button>
      </div>}
      {action==='return' && <>
        <select aria-label="İade ürünü" className={field} value={product} onChange={e=>setProduct(e.target.value)}>
          <option value="">Ürün seçin</option>
          {state.items.map(i=><option key={i.id} value={i.id}>{sale.lines.find(l=>l.productId===i.id)?.product} · {i.id} · Kalan {availableToReturn(state,i.id)}</option>)}
        </select>
        <label className="block">İade miktarı (temel birim)<Input type="number" min="1" step="1" value={qty||''} onChange={e=>setQty(Number(e.target.value))}/></label>
        {credit ? <p>Stok girişi +{qty} · İade tutarı {amount(credit.credit)} · Parasal iade {amount(credit.refund)}</p> :
          <p>Ürün ve geçerli bir miktar seçin.</p>}
      </>}
      {action!=='payment' && <Input aria-label="İşlem açıklaması" maxLength={300} value={note} onChange={e=>setNote(e.target.value)}
        placeholder={action==='ship'?'Taşıyıcı ve takip numarası':action==='deliver'?'Teslim alan ve teslim referansı':'İade nedeni ve belge referansı'}/>}
      {needsAccount && <select aria-label="TL hesabı" className={field} value={account} onChange={e=>setAccount(e.target.value)}>
        <option value="">{data.accounts.length?'TL kasa veya banka seçin':'Aktif TL hesabı tanımlayın'}</option>
        {data.accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}
      </select>}
      {needsAccount && <p>Yalnızca gerçekleşen para hareketini kaydedin. Bankaya talimat gönderilmez.</p>}
      <Button type="submit" disabled={disabled}>{actions[action]} kaydet</Button>
    </form>}
    {state.movements.map(m=><p className="border-t pt-2" key={m.requestId}>
      {new Date(m.time).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})} · {actions[m.kind]} {m.note}
      {m.kind==='claim'&&' · Dosya '+m.requestId.slice(0,8)+(m.serial?' · SN '+m.serial:'')}
      {m.claimId&&' · Dosya '+m.claimId.slice(0,8)+(m.kind==='return'?' · Hasarlı, stok girişi yok':'')}
      {m.resolution&&' · '+(m.resolution==='repaired'?'Onarıldı':'Reddedildi')}
      {m.quantity ? ' · '+m.productId+' × '+m.quantity+(m.credit?' · '+amount(m.credit):''):''}
      {m.cash ? ' · '+m.account+' '+amount(m.cash):''}
    </p>)}
  </div>
}

export function Operations({sales,data,run,busy,focus,choose}:Props & {
  sales:Invoice[];data:TradeData;focus:string;choose:(id:string)=>void
}) {
  const orders=sales.filter(i=>i.wholesale).sort((a,b)=>b.issueDate.localeCompare(a.issueDate)||b.id.localeCompare(a.id))
  const current=orders.find(i=>i.id===focus)
  const [filter,setFilter]=useState('')
  const [initialClaim,setInitialClaim]=useState('')
  const pending=orders.flatMap(i=>openClaims(i.wholesale!).map(c=>({invoice:i,claim:c})))
  const costs=new Map(data.costs.map(row=>[row.invoice+':'+row.product,row.cost]))
  const groups=new Map<string,{name:string;net:number;cost:number;unknown:boolean}>()
  for(const i of orders) {
    const s=i.wholesale!
    const row=groups.get(i.currentAccountId!)??{name:i.customer,net:0,cost:0,unknown:false}
    row.net+=s.net
    for(const item of s.items) {
      const cost=costs.get(i.id+':'+item.id)
      const units=item.quantity-(s.returned[item.id]??0)+(s.damaged?.[item.id]??0)
      if(cost==null && units) row.unknown=true
      else row.cost+=units*Math.round(Number(cost)*100)
    }
    groups.set(i.currentAccountId!,row)
  }
  return <div id="islemler" className="grid items-start gap-5 lg:grid-cols-2">
    <section className={card}>
      <h2 className="font-semibold">Tahsilat, iade ve sevkiyat</h2>
      {pending.length>0&&<details className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Açık garanti dosyaları · {pending.length}</summary>
        <div className="max-h-56 divide-y overflow-auto">{pending.map(({invoice,claim})=>
          <button key={claim.id} type="button" className="block w-full py-2 text-left hover:text-primary" onClick={()=>{setInitialClaim(claim.id);choose(invoice.id)}}>
            {invoice.customer} · {invoice.id} · {claim.serial||claim.id.slice(0,8)} · {claim.supplier?'Tedarikçide':'İncelemede'}
          </button>)}</div>
      </details>}
      <select aria-label="Sevkiyat filtresi" className={field} value={filter} onChange={e=>{setFilter(e.target.value);choose('')}}>
        <option value="">Tüm aşamalar</option>
        {Object.entries(stages).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <select aria-label="Toptan satış belgesi" className={field} value={current?.id??''} onChange={e=>choose(e.target.value)}>
        <option value="">Satış seçin</option>
        {orders.filter(i=>!filter||i.id===focus||(i.wholesale!.gross && i.wholesale!.stage===filter)).map(i=>
          <option key={i.id} value={i.id}>{i.id} · {i.customer} · {i.wholesale!.gross?stages[i.wholesale!.stage]:'Tam iade'}</option>)}
      </select>
      {current && <Order initialClaim={initialClaim} key={current.id+':'+current.wholesale!.movements.length} sale={current} data={data} run={run} busy={busy}/>}
    </section>
    <section className={card}>
      <h2 className="font-semibold">Müşteri kârlılığı</h2>
      <p className="text-xs text-muted-foreground">Hasarlı iadeler satıştan düşülür. Satılabilir stoğa dönmeyen parçaların maliyeti korunur.</p>
      <p className="text-sm text-muted-foreground">Tüm dönemler · Yalnızca onaylı toptan satışlar. İade sonrası KDV hariç satıştan çıkış anındaki ürün maliyeti düşülür. Genel giderler hariçtir.</p>
      {!groups.size && <p>Henüz onaylı toptan satış yok.</p>}
      <div className="max-h-96 space-y-3 overflow-auto">{[...groups].sort((a,b)=>b[1].net-a[1].net).map(([id,g])=>
        <div key={id} className="space-y-1 rounded-lg bg-muted p-3 text-sm"><strong>{g.name} · {id}</strong>
          <p>Satış {amount(g.net)} · Maliyet {g.unknown?'Eksik':amount(g.cost)}</p>
          {!g.unknown && <p>Brüt kâr {amount(g.net-g.cost)} {g.net?' · %'+((g.net-g.cost)*100/g.net).toFixed(1):''}</p>}
        </div>)}</div>
    </section>
  </div>
}
