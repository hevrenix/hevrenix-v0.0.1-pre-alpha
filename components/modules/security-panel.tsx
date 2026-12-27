'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Monitor, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { SectionCard } from '@/components/shared/module-primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api/client'

type Security = { enabled: boolean; available: boolean; remaining: number; otherSessions: number }
type Setup = { secret: string; ticket: string; qr: string }
const actions = {
  setup: 'Doğrulama uygulaması bağla',
  enable: 'Kodu doğrula',
  disable: 'İki adımlı doğrulamayı kapat',
  regenerate: 'Kurtarma kodlarını yenile',
  signOutOthers: 'Diğer oturumları kapat',
  codes: 'Kurtarma kodlarınız',
}
type Action = keyof typeof actions

function downloadCodes(codes: string[]) {
  const text = ['HEVRENIX kurtarma kodları', 'Her kod bir kez kullanılabilir.', '', ...codes].join('\n')
  const href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = href
  link.download = 'hevrenix-kurtarma-kodlari.txt'
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export function SecurityPanel() {
  const status = useQuery({
    queryKey: ['security'],
    queryFn: ({ signal }) => api.get<Security>('/auth/mfa', signal),
    staleTime: 0,
    retry: false,
  })
  const [action, setAction] = useState<Action | null>(null)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [codes, setCodes] = useState<string[]>([])
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  function close() {
    setPassword('')
    setCode('')
    setSetup(null)
    setCodes([])
    setError('')
    setAction(null)
  }

  async function submit() {
    if (!action || pending || action === 'codes') return
    setError('')
    setPending(true)
    try {
      if (action === 'setup') {
        setSetup(await api.post<Setup>('/auth/mfa/setup', { password }))
        setPassword('')
        setAction('enable')
        return
      }
      const body = action === 'enable' ? { action, ticket: setup?.ticket, code }
        : action === 'signOutOthers' ? { action, password } : { action, password, code }
      const response = await api.post<{ codes?: string[] }>('/auth/mfa/change', body)
      close()
      void status.refetch()
      if (response.codes) {
        setCodes(response.codes)
        setAction('codes')
      } else {
        toast.success(action === 'disable' ? 'İki adımlı doğrulama kapatıldı.' : 'Diğer oturumlar kapatıldı.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'İşlem tamamlanamadı.')
    } finally {
      setPending(false)
    }
  }

  const info = status.data
  return (
    <SectionCard title="Hesap güvenliği" contentClassName="divide-y">
      {status.isError ? <div role="alert">Güvenlik ayarları alınamadı.
        <Button variant="link" onClick={() => void status.refetch()}>Tekrar dene</Button>
      </div> : !info ? <p role="status">Ayarlar yükleniyor…</p> : <>
        <div className="flex flex-wrap items-center gap-4 pb-5">
          <ShieldCheck className="size-5 text-primary" aria-hidden />
          <div className="min-w-48 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-medium">İki adımlı doğrulama
              <Badge variant={info.enabled ? 'success' : 'secondary'}>{info.enabled ? 'Açık' : 'Kapalı'}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{info.enabled
              ? `${info.remaining} tek kullanımlık kurtarma kodunuz kaldı.`
              : 'Girişte şifrenizden sonra telefonunuzdaki doğrulama kodu istenir.'}</p>
            {!info.available && <p className="text-sm text-destructive">Doğrulama anahtarı sunucuda yapılandırılmalı.</p>}
          </div>
          {info.enabled ? <>
            <Button variant="outline" onClick={() => setAction('regenerate')}>Kodları yenile</Button>
            <Button variant="ghost" onClick={() => setAction('disable')}>Doğrulamayı kapat</Button>
          </> : <Button disabled={!info.available} onClick={() => setAction('setup')}>Kurulumu başlat</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-4 pt-5">
          <Monitor className="size-5 text-primary" aria-hidden />
          <div className="min-w-48 flex-1">
            <p className="font-medium">Diğer oturumlar</p>
            <p className="text-sm text-muted-foreground">{info.otherSessions
              ? `Bu cihazdaki oturumunuz dışında ${info.otherSessions} açık oturum var.`
              : 'Yalnızca bu oturum açık.'}</p>
          </div>
          {info.otherSessions > 0 && <Button variant="outline" onClick={() => setAction('signOutOthers')}>Diğer oturumları kapat</Button>}
        </div>
      </>}
      <Dialog open={action !== null} onOpenChange={open => { if (!open && !pending && action !== 'codes') close() }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!pending && action !== 'codes'}>
          <DialogHeader>
            <DialogTitle>{action && actions[action]}</DialogTitle>
            <DialogDescription>
              {action === 'codes' ? 'Kodları şimdi güvenli bir yere kaydedin. Bu ekranı kapatınca tekrar gösterilmezler.'
                : action === 'enable' ? 'QR kodunu doğrulama uygulamanızla okutun. Kurulum 10 dakika geçerlidir.'
                : action === 'regenerate' ? 'Önceki kurtarma kodları geçersiz olacak ve diğer oturumlar kapatılacak.'
                : action === 'disable' ? 'Bu işlemden sonra giriş için yalnızca şifreniz gerekecek. Diğer oturumlar kapatılacak.'
                : action === 'setup' ? 'Mevcut şifrenizi girin. Kurulum tamamlandığında diğer oturumlar kapatılır.'
                : 'Bu oturum açık kalır. Diğer cihazlarda yeniden giriş gerekir.'}
            </DialogDescription>
          </DialogHeader>
          {action === 'codes' ? <>
            <div className="grid justify-items-center gap-2 rounded-lg bg-muted p-4 text-sm">
              {codes.map(value => <code key={value} className="select-all">{value}</code>)}
            </div>
            <Button variant="outline" onClick={() => downloadCodes(codes)}><Download />Kodları indir</Button>
            <Button onClick={close}>Kodları kaydettim</Button>
          </> : <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit() }}>
            {action === 'enable' && setup ? <>
              <img className="mx-auto aspect-square w-52 rounded-lg" src={setup.qr} alt="Doğrulama uygulaması için QR kodu" />
              <details className="text-sm">
                <summary className="cursor-pointer text-primary">Anahtarı elle gir</summary>
                <code className="mt-2 block select-all break-all rounded-md bg-muted p-2">{setup.secret}</code>
              </details>
            </> : <label className="grid gap-2 font-medium">Mevcut şifreniz
              <Input required autoFocus autoComplete="current-password" type="password" value={password}
                onChange={event => setPassword(event.target.value)} disabled={pending} />
            </label>}
            {action !== 'setup' && action !== 'signOutOthers' && <label className="grid gap-2 font-medium">
              {action === 'enable' ? '6 haneli doğrulama kodu' : 'Doğrulama veya kurtarma kodu'}
              <Input required autoComplete="one-time-code" autoFocus={action === 'enable'} disabled={pending}
                inputMode={action === 'enable' ? 'numeric' : 'text'} maxLength={action === 'enable' ? 6 : 40}
                value={code} onChange={event => setCode(event.target.value)} />
            </label>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button className="w-full" type="submit" disabled={pending} variant={action === 'disable' ? 'destructive' : 'default'}>
              {pending ? 'İşleniyor…' : action === 'setup' ? 'Devam et' : action && actions[action]}
            </Button>
          </form>}
        </DialogContent>
      </Dialog>
    </SectionCard>
  )
}
