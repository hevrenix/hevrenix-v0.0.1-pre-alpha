'use client'

import {useState} from 'react'
import {ShieldCheck} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import type {Invoice} from '@/lib/data/invoices'
import {lira} from '@/lib/journal'
import {availableToReturn,openClaims,returnPreview,warrantyEnd,type TradeData} from '@/lib/trade'
import {istanbulDate} from '@/lib/data/follow-up'

const field='h-10 w-full rounded-lg border bg-background px-2 text-sm'
const money=(n:number)=>lira(BigInt(n))
const date=(s:string)=>s.split('-').reverse().join('.')
type Props={sale:Invoice;data:TradeData;busy:boolean;run:(body:Record<string,unknown>)=>Promise<boolean>;initialClaim?:string}

export function Warranty({sale,busy,data,run,initialClaim}:Props){
  const state=sale.wholesale!
  const claims=openClaims(state)
  const [selected,setSelected]=useState(claims.find(c=>c.id===initialClaim)?.id??claims[0]?.id??'')
  const [product,setProduct]=useState('')
  const [serial,setSerial]=useState('')
  const [qty,setQty]=useState(1)
  const [step,setStep]=useState('')
  const [note,setNote]=useState('')
  const [account,setAccount]=useState('')
  const claim=claims.find(c=>c.id===selected)
  const id=claim?.productId??product
  const item=state.items.find(i=>i.id===id)
  const end=warrantyEnd(sale.issueDate,item?.part?.warranty)
  const available=availableToReturn(state,id)
  const name=(pid:string)=>sale.lines.find(l=>l.productId===pid)?.product??pid
  const preview=claim&&step==='return'?returnPreview(state,id,claim.quantity,claim.id):null
  const invalid=claim?(!step||step==='return'&&(!preview||!!preview.refund&&!account)):
    (!item||!Number.isSafeInteger(qty)||qty<1||qty>available||!!serial.trim()&&qty!==1)
  if(state.stage!=='delivered'||!state.gross) return null
  return <details open={claims.length>0||undefined} className="rounded-xl border border-amber-500/40 p-3">
    <summary className="cursor-pointer font-semibold"><ShieldCheck className="mr-1 inline size-4"/>Garanti ve hasarlı iade · {claims.length} açık</summary>
    <form className="mt-4 space-y-3" onSubmit={async e=>{
      e.preventDefault()
      if(busy||invalid||!note.trim()) return
      const message=preview?'Hasarlı iade · '+money(preview.credit)+' satıştan düşülecek. Para iadesi '+money(preview.refund)+'.':
        !claim?'Parça incelemeye alınacak. Bakiye değişmeyecek.':
        step==='supplier'?'Tedarikçiye gönderim kaydedilecek.':'Müşteriye teslim kaydedilecek ve dosya kapanacak.'
      if(!confirm(sale.id+' · '+name(id)+' × '+(claim?.quantity??qty)+' · '+message+' Satılabilir stok artmaz. Onaylıyor musunuz?')) return
      const body=!claim?{kind:'claim',productId:id,quantity:qty,serial:serial.trim()}:
        step==='return'?{kind:'return',claimId:claim.id,productId:id,quantity:claim.quantity,...(preview?.refund?{account}:{})}:
        step==='supplier'?{kind:'supplier',claimId:claim.id}:{kind:'release',claimId:claim.id,resolution:step}
      await run({...body,invoice:sale.id,revision:state.movements.length,note})
    }}>
      <select aria-label="Garanti dosyası" className={field} value={selected} onChange={e=>{
        setSelected(e.target.value);setNote('');setStep('');setAccount('');setSerial('');setQty(1);setProduct('')
      }}>
        <option value="">Yeni inceleme aç</option>
        {claims.map(c=><option key={c.id} value={c.id}>{c.supplier?'Tedarikçide':'İncelemede'} · {name(c.productId)} · {c.serial||c.id.slice(0,8)}</option>)}
      </select>
      {!claim?<><select className={field} aria-label="Hasarlı ürün" value={product} onChange={e=>{setProduct(e.target.value);setQty(1);setSerial('')}}>
        <option value="">Parça seçin</option>
        {state.items.map(i=><option key={i.id} disabled={availableToReturn(state,i.id)<1} value={i.id}>
          {name(i.id)} · {i.part?.sku??i.id} · Kalan {availableToReturn(state,i.id)}
        </option>)}
      </select>
      <div className="grid gap-2 sm:grid-cols-[7rem_1fr]">
        <label>Adet<Input type="number" min={1} max={serial.trim()?1:available} value={qty||''} onChange={e=>setQty(Number(e.target.value))}/></label>
        <label>Seri no (isteğe bağlı)<Input maxLength={90} value={serial} onChange={e=>setSerial(e.target.value)}/></label>
      </div>
      <p className="text-xs text-muted-foreground">Seri numaralı parçaları tek tek kaydedin. Ürünü satış rafından ayrı tutun. İnceleme stok veya bakiye hareketi oluşturmaz.</p></>:
      <div className="space-y-2">
        <div className="space-y-1 break-words rounded-lg bg-muted p-3">
          <strong>{name(id)} × {claim.quantity} · {claim.supplier?'Tedarikçide':'İncelemede'}</strong>
          <p>{date(claim.date)} · Dosya {claim.id.slice(0,8)} {claim.serial&&' · SN '+claim.serial}</p>
          <p>{claim.note}</p>
          {claim.supplier&&<p>Tedarikçi · {claim.supplier}</p>}
        </div>
        <select aria-label="İnceleme kararı" className={field} value={step} onChange={e=>{setStep(e.target.value);setNote('');setAccount('')}}>
          <option value="">İşlem seçin</option>
          {!claim.supplier&&<option value="supplier">Tedarikçiye gönderimi kaydet</option>}
          <option value="repaired">Onarıldı · Müşteriye teslim edildi</option>
          <option value="rejected">Talep reddedildi · Müşteriye geri verildi</option>
          <option value="return">Hasarlı iadeyi onayla</option>
        </select>
      </div>}
      {item&&<p className="text-xs">{end?'Satış tarihine göre tahmini garanti bitişi '+date(end)+((claim?.date??istanbulDate())>end?' · Süre aşılmış':''):'Satış kaydında garanti süresi yok.'} Belgeyi kontrol edin.</p>}
      {preview&&<div className="space-y-2 rounded-lg border p-3">
        <p>İade tutarı {money(preview.credit)} · Borçtan düşülecek {money(preview.credit-preview.refund)}</p>
        <strong>Para iadesi {money(preview.refund)} · Stok girişi yok</strong>
        {preview.refund>0&&<>
          <select aria-label="Hasarlı iade hesabı" className={field} value={account} onChange={e=>setAccount(e.target.value)}>
            <option value="">İade yapılan TL hesabı</option>
            {data.accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}
          </select>
          <p className="text-xs">Yalnızca gerçekleşmiş ödemeyi kaydedin. Bankaya talimat gönderilmez.</p>
        </>}
      </div>}
      <Input aria-label="Garanti açıklaması" maxLength={300} value={note} onChange={e=>setNote(e.target.value)}
        placeholder={!claim?'Arıza ve teslim bilgisi':step==='supplier'?'Tedarikçi ve takip numarası':'Karar ve belge referansı'}/>
      <Button type="submit" disabled={busy||invalid||!note.trim()}>{claim?'Kararı kaydet':'İncelemeye al'}</Button>
    </form>
  </details>
}
