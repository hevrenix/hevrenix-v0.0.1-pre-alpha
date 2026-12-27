'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Brand } from '@/components/shared/brand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'

export default function LoginPage() {
  const router = useRouter()
  const { currentUser, isReady, login, logout, logoutFailed } = useAuth()
  const [tenantSlug, setTenantSlug] = useState('demo')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [challenge, setChallenge] = useState('')
  const needsCode = Boolean(challenge)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')

  const [pending, setPending] = useState(false)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    if (isReady && currentUser) {
      router.replace('/')
    }
  }, [currentUser, isReady, router])

  async function handleLogin() {
    if (pending || retrying) return
    setPending(true)
    setError('')
    try {
      const result = await login(tenantSlug.trim(), email.trim(), password, needsCode ? {challenge, code: code.trim()} : undefined)
      if (!result.ok) {
        if (result.challenge !== undefined) {
          setPassword('')
          setChallenge(result.challenge)
        } else {
          setError(result.message)
          setCode('')
        }
        return
      }
      router.replace('/')
    } catch {
      toast.error('Bağlantı kurulamadı. Tekrar deneyin.')
    } finally {
      setPending(false)
    }
  }

  async function retryLogout() {
    if (pending || retrying) return
    setRetrying(true)
    try {
      if (await logout()) window.location.replace('/login')
      else toast.error('Çıkış doğrulanamadı. Bağlantınızı kontrol edip tekrar deneyin.')
    } finally {
      setRetrying(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Brand large />
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void handleLogin()
          }}
          className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm sm:p-8"
        >
          <h1 className="text-xl font-semibold tracking-tight">{needsCode ? 'İki adımlı doğrulama' : 'Oturum aç'}</h1>
          {logoutFailed && (
            <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <p role="alert">
                Sunucu çıkışı doğrulamadı. Oturumunuz hâlâ açık olabilir. Verileriniz bu tarayıcıda gizlendi.
              </p>
              <Button type="button" variant="outline" disabled={pending || retrying} onClick={retryLogout}>
                {retrying ? 'Çıkış deneniyor…' : 'Çıkışı tekrar dene'}
              </Button>
            </div>
          )}
          {needsCode ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">3 dakika içinde uygulamanızdaki 6 haneli kodu veya tek kullanımlık kurtarma kodunu girin.</p>
              <label className="block space-y-2 text-sm font-medium">Doğrulama kodu
                <Input required autoFocus autoComplete="one-time-code" maxLength={40} value={code}
                  onChange={event => setCode(event.target.value)} className="h-11 text-center font-mono tracking-wider" />
              </label>
            </div>
          ) : <fieldset disabled={pending || retrying || !isReady} className="space-y-5">
          <label className="block space-y-2 text-sm font-medium">
            İşletme kodu
            <Input required className="h-10" value={tenantSlug} onChange={(event) => setTenantSlug(event.target.value)} />
          </label>
          <label className="block space-y-2 text-sm font-medium">
            E-posta
            <Input required className="h-10" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="block space-y-2 text-sm font-medium">
            Şifre
            <Input required className="h-10" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          </fieldset>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button className="h-10 w-full" type="submit" disabled={!isReady || pending || retrying}>
            {pending ? 'Giriş yapılıyor…' : needsCode ? 'Doğrula ve giriş yap' : 'Giriş yap'}
          </Button>
          {needsCode && <Button type="button" variant="ghost" className="w-full" disabled={pending} onClick={() => {
            setChallenge('')
            setCode('')
            setPassword('')
            setError('')
          }}>Giriş bilgilerine dön</Button>}
        </form>
      </div>
    </main>
  )
}
