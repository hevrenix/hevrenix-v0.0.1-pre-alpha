'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { downloadExcel, readCatalog, readPrices, type Sheet } from '@/lib/excel'
import { catalogColumns, priceColumns, previewPrices, type ImportRow, type PriceChange } from '@/lib/product-import'
import type { Product } from '@/lib/data/products'

export function ExcelExport({ name, sheets }: { name: string; sheets: () => Sheet[] }) {
  const [busy, setBusy] = useState(false)
  return <Button variant="outline" disabled={busy} onClick={async () => {
    setBusy(true)
    try { await downloadExcel(name, sheets()) }
    catch { toast.error('Excel dosyası hazırlanamadı.') }
    finally { setBusy(false) }
  }}><Download />{busy ? 'Hazırlanıyor…' : 'Excel indir'}</Button>
}

const tl=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'})
export function CatalogExcel({ products,catalog }: { products: Product[];catalog:Product[] }) {
  const { isManager } = useAuth()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<ImportRow[]>([])
  const [pricing,setPricing]=useState(false)
  const [changes,setChanges]=useState<PriceChange[]>([])
  const [issues,setIssues]=useState<string[]>([])
  const [unchanged,setUnchanged]=useState(0)
  function clearPreview(){
    setRows([]);setChanges([]);setIssues([]);setError('');setUnchanged(0)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    setBusy(true)
    try {
      const result = pricing?await api.post<{count:number}>('/products/import-prices',changes)
        :await api.post<{ count:number }>('/products/import', rows)
      await client.invalidateQueries({ queryKey:['products'] })
      setOpen(false)
      toast.success(result.count + (pricing?' ürünün fiyatı güncellendi.':' ürün eklendi.'))
    } catch (e) { setError(e instanceof Error ? e.message : 'Ürünler eklenemedi.') }
    finally { setBusy(false) }
  }
  return <>
    <ExcelExport name="urunler" sheets={() => [{ title:'Ürünler', headers:[...catalogColumns,'Stok','Kategori','Durum'], rows:products.map(p => [
      p.sku,p.name,p.barcode,p.unit,p.costPrice,p.salePrice,p.taxRate,p.reorderPoint,p.brand,
      p.part?.makerCode??'',p.part?.oem.join('; ')??'',p.part?.shelf??'',p.part?.group??'',p.stock,p.category,p.status,
    ]) }]} />
    {isManager && <Button variant="outline" onClick={() => { clearPreview();setPricing(false);setOpen(true) }}><Upload />İçe aktar</Button>}
    <Dialog open={isManager && open} onOpenChange={next => { if (!busy) setOpen(next) }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Excel’den katalog aktarımı</DialogTitle>
          <DialogDescription>En fazla 500 satır · 3 MB · XLSX. Kodları metin, fiyatları sayı olarak girin.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {['Yeni ürünler','Fiyat güncelle'].map((label,i)=><Button key={label} disabled={busy} aria-pressed={pricing===!!i}
            variant={pricing===!!i?'default':'ghost'} onClick={()=>{if(pricing!==!!i){clearPreview();setPricing(!!i)}}}>{label}</Button>)}
        </div>
        <p className="text-sm text-muted-foreground">{pricing?'SKU ile eşleşen aktif ürünlerin maliyeti ve KDV hariç liste fiyatı değişir. Müşteriye özel fiyatlar ve stok korunur.':
          'Yeni ürünler sıfır stokla açılır. Parça alanları isteğe bağlıdır. Birden fazla OEM kodunu noktalı virgülle ayırın.'}</p>
        <Button variant="outline" onClick={() => downloadExcel(pricing?'fiyat-sablonu':'urun-sablonu',
          [{title:'Ürünler',headers:pricing?priceColumns:catalogColumns,rows:[]}]).catch(() => toast.error('Şablon hazırlanamadı.'))}>Şablon indir</Button>
        {pricing&&<Button variant="outline" onClick={()=>downloadExcel('liste-fiyatlari',[{title:'Fiyatlar',headers:priceColumns,
          rows:products.filter(p=>p.status==='active').map(p=>[p.sku,p.costPrice,p.salePrice])}]).catch(()=>toast.error('Liste hazırlanamadı.'))}>Filtredeki aktif ürünlerin fiyatlarını indir</Button>}
        <input key={String(pricing)} aria-label={pricing?'Fiyat dosyası':'Ürün dosyası'} className="w-full rounded-lg border p-3 text-sm" type="file" accept=".xlsx" disabled={busy} onChange={async event => {
          const file = event.target.files?.[0]
          if (!file) return
          setBusy(true);clearPreview()
          try {
            if (file.size > 3000000) throw new Error('Dosya en fazla 3 MB olabilir.')
            const buffer=await file.arrayBuffer()
            if(pricing){
              const prices=await readPrices(buffer)
              const result=previewPrices(prices,catalog)
              setChanges(result.changes);setIssues(result.errors)
              setUnchanged(prices.length-result.changes.length-result.errors.length)
            }else{
              const items=await readCatalog(buffer)
              const skus=new Set(catalog.map(p=>p.sku)),codes=new Set(catalog.map(p=>p.barcode))
              setIssues(items.filter(r=>skus.has(r.sku)||r.barcode&&codes.has(r.barcode))
                .map(r=>r.sku+' · '+(skus.has(r.sku)?'SKU':'Barkod')+' zaten kayıtlı'))
              setRows(items)
            }
          } catch (e) { setError(e instanceof Error ? e.message : 'Dosya okunamadı.') }
          finally { setBusy(false) }
        }} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!!issues.length&&<div role="alert" className="max-h-28 overflow-auto rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <strong>{issues.length} sorun giderilmeden kayıt yapılamaz.</strong>
          {issues.map((issue,i)=><p key={i}>{issue}</p>)}</div>}
        {!!rows.length && <ul className="max-h-44 overflow-auto divide-y text-sm">{rows.map(row => <li className="py-2" key={row.sku}>{row.sku} · {row.name} · {tl.format(row.salePrice)} {row.shelf&&' · Raf '+row.shelf}</li>)}</ul>}
        {!!unchanged&&<p className="text-sm text-muted-foreground">{unchanged} ürünün fiyatı aynı kalacak.</p>}
        {!!changes.length&&<div className="max-h-64 overflow-auto rounded-lg border">
          <table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
            <thead className="sticky top-0 bg-muted"><tr>{['SKU','Maliyet','Satış fiyatı'].map(s=><th className="p-2" key={s}>{s}</th>)}</tr></thead>
            <tbody>{changes.map(r=><tr className="border-t" key={r.id}><td className="p-2 font-medium">{r.sku}
              {r.salePrice<r.costPrice&&<p className="text-xs text-destructive">Maliyet altında</p>}</td>
              {[[r.oldCost,r.costPrice],[r.oldSale,r.salePrice]].map(([before,after],i)=><td className="p-2" key={i}>
                {before!==after&&<span className="text-muted-foreground">{tl.format(before)} → </span>}{tl.format(after)}</td>)}
            </tr>)}</tbody>
          </table>
        </div>}
        <Button disabled={busy||!!issues.length||!!error||(!rows.length&&!changes.length)} onClick={save}>{busy ? 'İşleniyor…' : changes.length?changes.length+' fiyatı güncelle':rows.length ? rows.length + ' ürünü ekle' : 'Dosya seçin'}</Button>
      </DialogContent>
    </Dialog>
  </>
}
