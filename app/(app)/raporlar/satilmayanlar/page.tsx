'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { lira } from '@/lib/journal'
import { formatDate, formatNumber } from '@/lib/ui-meta'

type Report = {
  total:number; never:number; missing:number; amount:string
  items:{id:string;sku:string;name:string;shelf:string|null;qty:number;unit:string;age:number;last_sale:string|null;value:string|null}[]
}

export default function IdleStock() {
  const {currentUser,isManager} = useAuth()
  const [days,setDays] = useState(30)
  const [page,setPage] = useState(1)
  const [search,setSearch] = useState('')
  const [input,setInput] = useState('')
  const {data,isError,refetch,isFetching} = useQuery({
    queryKey:['idle-stock',currentUser?.tenantId,currentUser?.id,days,page,search],
    queryFn:({signal}) => api.get<Report>('/reports/idle-stock?days='+days+'&page='+page+'&search='+encodeURIComponent(search),signal),
    enabled:isManager,
  })
  if (!isManager) return <p>Bu rapor için yönetici yetkisi gerekiyor.</p>
  return <>
    <PageHeader title="Satılmayan parçalar" description="Tüm depolarda toplam stoğu pozitif olan aktif parçalar. Tam iade edilen satışlar sayılmaz.">
      <Button disabled={isFetching} onClick={()=>refetch()} variant="outline">Yenile</Button>
    </PageHeader>
    <div className="flex flex-wrap gap-2">
      {[30,60,90].map(n=><Button key={n} aria-pressed={n===days} variant={n===days?'default':'outline'}
        onClick={()=>{setDays(n);setPage(1)}}>{n}+ gün</Button>)}
      <form className="flex gap-2" onSubmit={e=>{e.preventDefault();setSearch(input.trim());setPage(1)}}>
        <Input aria-label="Parça ara" placeholder="Ad, SKU, OEM, raf" maxLength={100} value={input} onChange={e=>setInput(e.target.value)}/>
        <Button type="submit">Ara</Button>
      </form>
      {search && <Button variant="outline" onClick={()=>{setSearch('');setInput('');setPage(1)}}>Temizle · {search}</Button>}
    </div>
    {isError ? <p role="alert">Rapor alınamadı.</p> : !data ? <p>Hesaplanıyor…</p> : <>
      <MetricGrid items={[
        {label:'Parça çeşidi',value:String(data.total)}, {label:'Hiç satılmamış',value:String(data.never)},
        {label:'Tahmini stok maliyeti',value:lira(BigInt(data.amount))}, {label:'Maliyeti eksik',value:String(data.missing)},
      ]}/>
      <SectionCard title={days+' gündür veya daha uzun süredir satılmayanlar'}
        description="Süre son satıştan, hiç satılmadıysa ilk stok hareketinden başlar. Tutar güncel kart maliyetiyle hesaplanır. Fiyatı eksik parçalar toplama dahil edilmez.">
        <Table><TableHeader><TableRow>{['Parça','Raf','Stok','Son satış','Süre','Stok maliyeti'].map(h=><TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{data.items.map(r=><TableRow key={r.id}>
            <TableCell>{r.name}<small className="block text-muted-foreground">{r.sku}</small></TableCell>
            <TableCell>{r.shelf||'—'}</TableCell><TableCell>{formatNumber(r.qty)} {r.unit}</TableCell>
            <TableCell>{r.last_sale?formatDate(r.last_sale):'Hiç satılmadı'}</TableCell>
            <TableCell>{r.age} gün</TableCell><TableCell>{r.value?lira(BigInt(r.value)):'Eksik'}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
        {!data.items.length && <p className="p-4">Bu sayfada eşleşen parça yok.</p>}
        {(data.total>50||page>1) && <div className="flex items-center gap-3 p-3">
          <Button disabled={page===1} onClick={()=>setPage(page-1)}>Önceki</Button>
          {page} / {Math.ceil(data.total/50)}
          <Button disabled={page*50>=data.total} onClick={()=>setPage(page+1)}>Sonraki</Button>
        </div>}
      </SectionCard>
    </>}
  </>
}
