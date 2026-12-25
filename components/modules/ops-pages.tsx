'use client'
import {accountRoles,roleLabels,isStaff,duties,type AccountRole} from '@/lib/roles'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useAppSettings, type AppSettings } from '@/hooks/use-app-settings'
import { useAuth } from '@/hooks/use-auth'
import { SecurityPanel } from '@/components/modules/security-panel'
import { useErpCollections } from '@/hooks/use-erp-store'
import { PageHeader } from '@/components/shared/page-header'
import { DetailList, MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  balanceMeta,
} from '@/lib/data/accounts'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'
import { api } from '@/lib/api/client'

type ManagedUser = {
  id: string
  name: string
  email: string
  role: AccountRole
  active: boolean
}

function readHash() {
  if (typeof window === 'undefined') return ''
  return window.location.hash.replace('#', '')
}

const emptyAccountForm = {
  name: '',
  type: 'customer',
  taxNumber: '',
  city: '',
  phone: '',
  email: '',
  creditLimit: '0',
}

export function CurrentAccountsPageClient() {
  const {
    createCurrentAccount,
    currentAccounts,
    deleteCurrentAccount,
    getStatementByAccountId,
    updateCurrentAccount,
  } = useErpCollections()
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'all' | 'customer' | 'supplier'>('all')
  const [selectedId, setSelectedId] = useState('CARI-001')
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [closingAccount, setClosingAccount] = useState(false)
  const [form, setForm] = useState(emptyAccountForm)

  useEffect(() => {
    const hash = readHash()
    if (hash) setSelectedId(hash)
  }, [])

  const filteredAccounts = useMemo(
    () =>
      currentAccounts.filter((account) => {
        const matchesTab = tab === 'all' || account.type === tab
        const haystack =
          `${account.name} ${account.taxNumber} ${account.city} ${account.email}`.toLocaleLowerCase(
            'tr-TR',
          )
        return (
          matchesTab && haystack.includes(query.toLocaleLowerCase('tr-TR'))
        )
      }),
    [currentAccounts, query, tab],
  )

  const selectedAccount =
    currentAccounts.find((account) => account.id === selectedId) ??
    filteredAccounts[0] ??
    currentAccounts[0]

  const isCreating = isFormOpen || !selectedAccount

  useEffect(() => {
    if (isCreating) {
      setForm(emptyAccountForm)
      return
    }

    setForm({
      name: selectedAccount.name,
      type: selectedAccount.type,
      taxNumber: selectedAccount.taxNumber,
      city: selectedAccount.city,
      phone: selectedAccount.phone,
      email: selectedAccount.email,
      creditLimit: String(selectedAccount.creditLimit),
    })
  }, [selectedAccount, isCreating])
  const previewStatement = isCreating ? [] : getStatementByAccountId(selectedAccount.id) ?? []

  const receivable = currentAccounts
    .filter((item) => item.balance > 0)
    .reduce((sum, item) => sum + item.balance, 0)
  const payable = currentAccounts
    .filter((item) => item.balance < 0)
    .reduce((sum, item) => sum + Math.abs(item.balance), 0)

  function updateField<K extends keyof typeof form>(key: K, value: string) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function handleCreate() {
    const nextAccount = await createCurrentAccount({
      name: form.name,
      type: form.type as 'customer' | 'supplier',
      taxNumber: form.taxNumber,
      city: form.city,
      phone: form.phone,
      email: form.email,
      creditLimit: Number(form.creditLimit || 0),
      balance: 0,
    })

    toast.success('Cari hesap olusturuldu')
    setSelectedId(nextAccount.id)
    setIsFormOpen(false)
  }

  async function handleUpdate() {
    if (!selectedAccount) {
      return
    }

    await updateCurrentAccount(selectedAccount.id, {
      name: form.name,
      type: form.type as 'customer' | 'supplier',
      taxNumber: form.taxNumber,
      city: form.city,
      phone: form.phone,
      email: form.email,
      creditLimit: Number(form.creditLimit || 0),
    })

    toast.success('Cari hesap guncellendi')
  }

  async function handleDelete() {
    if (!selectedAccount || closingAccount) return

    setClosingAccount(true)
    try {
      await deleteCurrentAccount(selectedAccount.id)
      setSelectedId((current) => current === selectedAccount.id ? '' : current)
      toast.success('Cari hesap kapatıldı.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Cari hesap kapatılamadı.')
    } finally {
      setClosingAccount(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Cari Hesaplar"
        description="Musteri ve tedarikci bakiyeleri ile hesap hareketleri."
        actions={
          selectedAccount && (
            <Button onClick={() => setIsFormOpen((current) => !current)}>
              {isCreating ? 'Vazgeç' : 'Yeni Cari Ekle'}
            </Button>
          )
        }
      />

      <MetricGrid
        items={[
          { label: 'Toplam Cari', value: formatNumber(currentAccounts.length) },
          {
            label: 'Alacak',
            value: formatCurrency(receivable),
            badge: 'Musteri',
            badgeVariant: 'success',
          },
          {
            label: 'Borc',
            value: formatCurrency(payable),
            badge: 'Tedarikci',
            badgeVariant: 'destructive',
          },
          {
            label: 'Riskte Hesap',
            value: formatNumber(
              currentAccounts.filter(
                (item) => Math.abs(item.balance) > item.creditLimit * 0.5,
              ).length,
            ),
            badge: 'Takip',
            badgeVariant: 'warning',
          },
        ]}
      />

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard
          title="Cari Liste"
          description="Bakiyeler ve limitler"
          contentClassName="px-0 xl:col-span-2"
          action={
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Cari ara..."
              className="w-56"
            />
          }
        >
          <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
            <TabsList className="mx-4 mt-1">
              <TabsTrigger value="all">Tumu</TabsTrigger>
              <TabsTrigger value="customer">Musteri</TabsTrigger>
              <TabsTrigger value="supplier">Tedarikci</TabsTrigger>
            </TabsList>
          </Tabs>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Cari</TableHead>
                <TableHead>Tip</TableHead>
                <TableHead>Sehir</TableHead>
                <TableHead>Telefon</TableHead>
                <TableHead className="text-right">Bakiye</TableHead>
                <TableHead className="text-right">Limit</TableHead>
                <TableHead>Durum</TableHead>
                <TableHead className="pr-6 text-right">Detay</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredAccounts.map((account) => {
                const meta = balanceMeta(account.balance)
                const isSelected = !isCreating && account.id === selectedAccount.id

                return (
                  <TableRow
                    key={account.id}
                    id={account.id}
                    className="scroll-mt-24 cursor-pointer data-[state=selected]:bg-muted"
                    data-state={isSelected ? 'selected' : undefined}
                    onClick={() => { setIsFormOpen(false); setSelectedId(account.id) }}
                  >
                    <TableCell className="pl-6">
                      <div className="flex flex-col">
                        <span className="font-medium">{account.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {account.taxNumber}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {account.type === 'customer' ? 'Musteri' : 'Tedarikci'}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {account.city}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {account.phone}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {formatCurrency(account.balance)}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {formatCurrency(account.creditLimit)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        render={
                          <Link href={`/cari-hesaplar/${account.id}`}>Ekstre</Link>
                        }
                      />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </SectionCard>

        <SectionCard
          title={isCreating ? 'Yeni cari hesap' : selectedAccount.name}
          description={isCreating ? 'Yeni hesap sıfır bakiye ile açılır.' : 'Seçili cari için son hesap hareketleri'}
          contentClassName="space-y-3"
        >
          <div className="grid gap-3">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="account-name">Cari Adi</FieldLabel>
                <Input
                  id="account-name"
                  value={form.name}
                  onChange={(event) => updateField('name', event.target.value)}
                />
              </Field>
              <div className="grid gap-3 md:grid-cols-2">
                <Input
                  value={form.type}
                  onChange={(event) => updateField('type', event.target.value)}
                />
                <Input
                  value={form.taxNumber}
                  onChange={(event) => updateField('taxNumber', event.target.value)}
                />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Input
                  value={form.city}
                  onChange={(event) => updateField('city', event.target.value)}
                />
                <Input
                  value={form.phone}
                  onChange={(event) => updateField('phone', event.target.value)}
                />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Input
                  value={form.email}
                  onChange={(event) => updateField('email', event.target.value)}
                />
                <Input
                  value={form.creditLimit}
                  onChange={(event) =>
                    updateField('creditLimit', event.target.value)
                  }
                />
              </div>
            </FieldGroup>
            <div className="flex gap-2">
              <Button onClick={() => void (isCreating ? handleCreate() : handleUpdate())}>
                {isCreating ? 'Cariyi Kaydet' : 'Degisiklikleri Kaydet'}
              </Button>
              {!isCreating ? (
                <Button variant="outline" disabled={closingAccount} onClick={() => void handleDelete()}>
                  {closingAccount ? 'Kapatılıyor…' : 'Hesabı kapat'}
                </Button>
              ) : null}
            </div>
          </div>
          {previewStatement.map((row) => (
            <div key={row.id} className="rounded-lg border p-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium">{row.description}</span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(row.date)}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between text-muted-foreground">
                <span>Bakiye</span>
                <span className="font-medium text-foreground">
                  {formatCurrency(row.balance)}
                </span>
              </div>
            </div>
          ))}
        </SectionCard>
      </div>
    </>
  )
}

export function CurrentAccountDetailPageClient() {
  const params = useParams<{ id: string }>()
  const { currentAccounts, getCurrentAccountById, getStatementByAccountId, invoices, quotations } =
    useErpCollections()
  const account = getCurrentAccountById(params.id)

  if (!account) {
    return (
      <SectionCard
        title="Cari Hesap Bulunamadi"
        description="Istenen cari karti mevcut kayitlarda yer almiyor."
      >
        <Button render={<Link href="/cari-hesaplar">Cari listeye don</Link>} />
      </SectionCard>
    )
  }

  const statement = getStatementByAccountId(account.id)
  const accountInvoices = invoices.filter((invoice) => invoice.customer === account.name)
  const accountQuotations = quotations.filter(
    (quotation) => quotation.customer === account.name,
  )
  const meta = balanceMeta(account.balance)
  const avgInvoice =
    accountInvoices.length > 0
      ? accountInvoices.reduce(
          (sum, invoice) => sum + invoice.lines.reduce((lineSum, line) => lineSum + line.quantity * line.unitPrice * (1 + line.taxRate / 100), 0),
          0,
        ) / accountInvoices.length
      : 0

  return (
    <>
      <PageHeader
        title={account.name}
        description={`${account.id} kodlu cari hesap icin bakiye, ekstre ve belge ozetleri.`}
      >
        <Button variant="outline" render={<Link href="/cari-hesaplar">Listeye Don</Link>} />
      </PageHeader>

      <MetricGrid
        items={[
          { label: 'Cari Tipi', value: account.type === 'customer' ? 'Musteri' : 'Tedarikci' },
          {
            label: 'Guncel Bakiye',
            value: formatCurrency(account.balance),
            badge: meta.label,
            badgeVariant: meta.variant,
          },
          { label: 'Kredi Limiti', value: formatCurrency(account.creditLimit) },
          { label: 'Ortalama Belge', value: formatCurrency(avgInvoice) },
        ]}
      />

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard
          title="Cari Kart"
          description="Iletisim ve vergi bilgileri"
          contentClassName="space-y-4"
        >
          <DetailList
            items={[
              { label: 'Cari Kod', value: account.id },
              { label: 'Sehir', value: account.city },
              { label: 'Telefon', value: account.phone },
              { label: 'E-Posta', value: account.email },
              { label: 'Vergi / TCKN', value: account.taxNumber },
              {
                label: 'Sistem Icindeki Pay',
                value: `${formatNumber(
                  Math.round((statement.length / Math.max(currentAccounts.length, 1)) * 100),
                )}%`,
              },
            ]}
          />
        </SectionCard>

        <SectionCard
          title="Belge Ozetleri"
          description="Cari uzerindeki teklif ve fatura akisinin kisa ozeti"
          contentClassName="space-y-3"
        >
          <div className="rounded-lg border p-3 text-sm">
            <p className="text-muted-foreground">Fatura Adedi</p>
            <p className="mt-1 font-medium">{formatNumber(accountInvoices.length)}</p>
          </div>
          <div className="rounded-lg border p-3 text-sm">
            <p className="text-muted-foreground">Teklif Adedi</p>
            <p className="mt-1 font-medium">{formatNumber(accountQuotations.length)}</p>
          </div>
          <div className="space-y-2">
            {accountInvoices.slice(0, 3).map((invoice) => (
              <Link
                key={invoice.id}
                href={`/faturalar/${invoice.id}`}
                className="flex items-center justify-between rounded-lg border p-3 text-sm transition-colors hover:bg-muted/50"
              >
                <span className="font-medium">{invoice.id}</span>
                <Badge variant={balanceMeta(account.balance).variant}>
                  {formatDate(invoice.issueDate)}
                </Badge>
              </Link>
            ))}
          </div>
        </SectionCard>

        <SectionCard
          title="Hesap Durumu"
          description="Bakiye gorunumu ve takip durumu"
          contentClassName="space-y-3"
        >
          <div className="rounded-lg border p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Durum</span>
              <Badge variant={meta.variant}>{meta.label}</Badge>
            </div>
            <div className="mt-4 flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Ekstre Satiri</span>
              <span className="font-medium">{formatNumber(statement.length)}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Acik Teklif</span>
              <span className="font-medium">
                {formatNumber(
                  accountQuotations.filter((item) => ['draft', 'sent'].includes(item.status)).length,
                )}
              </span>
            </div>
          </div>
        </SectionCard>
      </div>

      <SectionCard
        title="Cari Ekstresi"
        description="Borclu ve alacakli hareketlerin kronolojik listesi"
        contentClassName="px-0"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Tarih</TableHead>
              <TableHead>Aciklama</TableHead>
              <TableHead className="text-right">Borc</TableHead>
              <TableHead className="text-right">Alacak</TableHead>
              <TableHead className="pr-6 text-right">Bakiye</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {statement.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="pl-6 text-muted-foreground">
                  {formatDate(row.date)}
                </TableCell>
                <TableCell className="font-medium">{row.description}</TableCell>
                <TableCell className="text-right">
                  {row.credit ? formatCurrency(row.credit) : '-'}
                </TableCell>
                <TableCell className="text-right">
                  {row.debit ? formatCurrency(row.debit) : '-'}
                </TableCell>
                <TableCell className="pr-6 text-right font-medium">
                  {formatCurrency(row.balance)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SectionCard>
    </>
  )
}

export { FinancePageClient } from './finance-page'
export { LeadsPageClient, DealsPageClient, TasksPageClient } from './crm-pages'

export function SettingsPageClient() {
  const { settings, updateSettings, isReady } = useAppSettings()
  const { currentUser, isAdmin } = useAuth()
  const [form, setForm] = useState(settings)
  const canManageSettings = isAdmin
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [userDialogOpen, setUserDialogOpen] = useState(false)
  const [editingUserId, setEditingUserId] = useState<string | null>(null)
  const editingSelf = editingUserId === currentUser?.id
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'sales' as ManagedUser['role'],
    active: true,
  })
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  })

  useEffect(() => {
    if (isReady) setForm(settings)
  }, [isReady, settings])

  useEffect(() => {
    if (!canManageSettings) {
      setUsers([])
      return
    }

    let cancelled = false
    setUsersLoading(true)

    void api
      .get<ManagedUser[] | { data: ManagedUser[] }>('/users')
      .then((result) => {
        if (cancelled) {
          return
        }

        const nextUsers = Array.isArray(result)
          ? result
          : Array.isArray((result as { data?: ManagedUser[] }).data)
            ? ((result as { data: ManagedUser[] }).data as ManagedUser[])
            : []
        setUsers(nextUsers)
      })
      .catch(() => {
        if (!cancelled) {
          toast.error('Kullanici listesi alinamadi')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setUsersLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [canManageSettings])

  function updateField<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setForm((current: AppSettings) => ({ ...current, [key]: value }))
  }

  function updateUserField<K extends keyof typeof userForm>(key: K, value: (typeof userForm)[K]) {
    setUserForm((current) => ({ ...current, [key]: value }))
  }

  function updatePasswordField<K extends keyof typeof passwordForm>(
    key: K,
    value: (typeof passwordForm)[K],
  ) {
    setPasswordForm((current) => ({ ...current, [key]: value }))
  }

  async function reloadUsers() {
    if (!canManageSettings) {
      return
    }

    setUsersLoading(true)
    try {
      const result = await api.get<ManagedUser[] | { data: ManagedUser[] }>('/users')
      const nextUsers = Array.isArray(result)
        ? result
        : Array.isArray((result as { data?: ManagedUser[] }).data)
          ? ((result as { data: ManagedUser[] }).data as ManagedUser[])
          : []
      setUsers(nextUsers)
    } finally {
      setUsersLoading(false)
    }
  }

  function openCreateUserDialog() {
    setEditingUserId(null)
    setUserForm({
      name: '',
      email: '',
      password: '',
      role: 'sales',
      active: true,
    })
    setUserDialogOpen(true)
  }

  function openEditUserDialog(user: ManagedUser) {
    setEditingUserId(user.id)
    setUserForm({
      name: user.name,
      email: user.email,
      password: '',
      role: user.role,
      active: user.active,
    })
    setUserDialogOpen(true)
  }

  async function handleSave() {
    if (!canManageSettings) {
      toast.error('Bu alani sadece yonetici guncelleyebilir')
      return
    }

    await updateSettings(form)
    toast.success('Ayarlar kaydedildi')
  }

  async function handleSaveUser() {
    try {
      if (editingUserId) {
        await api.put(`/users/${editingUserId}`, {
          name: userForm.name,
          ...(!editingSelf && { role: userForm.role, active: userForm.active }),
        })
        toast.success('Kullanici guncellendi')
      } else {
        await api.post('/users', {
          name: userForm.name,
          email: userForm.email,
          password: userForm.password,
          role: userForm.role,
        })
        toast.success('Kullanici olusturuldu')
      }

      setUserDialogOpen(false)
      await reloadUsers()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Kullanici kaydedilemedi')
    }
  }

  async function handleDeleteUser(user: ManagedUser) {
    if (user.id === currentUser?.id) {
      toast.error('Kendi kullanicinizi pasife alamazsiniz')
      return
    }

    try {
      await api.delete(`/users/${user.id}`)
      toast.success('Kullanici pasife alindi')
      await reloadUsers()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Kullanici silinemedi')
    }
  }

  async function handlePasswordChange() {
    if (passwordForm.newPassword.length < 12) {
      toast.error('Yeni şifre en az 12 karakter olmalı.')
      return
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      toast.error('Yeni sifre alanlari ayni olmali')
      return
    }

    try {
      await api.patch('/auth/password', {
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      })
      setPasswordForm({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      })
      window.location.replace('/login')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Sifre guncellenemedi')
    }
  }

  return (
    <>
      <PageHeader
        title="Ayarlar"
        description="Sistem genel ayarlari ve operasyon tercihleri."
        actions={
          <Button onClick={() => void handleSave()} disabled={!canManageSettings}>
            Degisiklikleri Kaydet
          </Button>
        }
      />

      {!canManageSettings ? (
        <SectionCard
          title="Firma ayarları"
          description="Firma bilgilerini yalnızca yöneticiler değiştirebilir."
        >
          <p className="text-sm text-muted-foreground">
            Kendi şifrenizi ve giriş tercihlerinizi Güvenlik sekmesinden yönetebilirsiniz.
          </p>
        </SectionCard>
      ) : null}

      <Tabs defaultValue="company">
        <TabsList>
          <TabsTrigger value="company">Firma Bilgileri</TabsTrigger>
          <TabsTrigger value="notifications">Bildirimler</TabsTrigger>
          <TabsTrigger value="security">Güvenlik</TabsTrigger>
          {canManageSettings ? (
            <TabsTrigger value="users">Kullanicilar</TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="company">
          <SectionCard
            title="Sirket Bilgileri"
            description="Baslikta ve belgelerde kullanilan alanlar"
            contentClassName="space-y-4"
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="company-name">Firma Unvani</FieldLabel>
                <Input
                  id="company-name"
                  value={form.companyName}
                  onChange={(event) =>
                    updateField('companyName', event.target.value)
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="company-address">Adres</FieldLabel>
                <Input
                  id="company-address"
                  value={form.companyAddress}
                  onChange={(event) =>
                    updateField('companyAddress', event.target.value)
                  }
                />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="company-tax-office">Vergi Dairesi</FieldLabel>
                  <Input
                    id="company-tax-office"
                    value={form.taxOffice}
                    onChange={(event) =>
                      updateField('taxOffice', event.target.value)
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="company-tax-number">Vergi No</FieldLabel>
                  <Input
                    id="company-tax-number"
                    value={form.taxNumber}
                    onChange={(event) =>
                      updateField('taxNumber', event.target.value)
                    }
                  />
                </Field>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Input
                  value={form.phone}
                  onChange={(event) => updateField('phone', event.target.value)}
                  placeholder="Telefon"
                />
                <Input
                  value={form.email}
                  onChange={(event) => updateField('email', event.target.value)}
                  placeholder="E-posta"
                />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Input
                  value={form.website}
                  onChange={(event) => updateField('website', event.target.value)}
                  placeholder="Web sitesi"
                />
                <Input
                  value={form.logoUrl}
                  onChange={(event) => updateField('logoUrl', event.target.value)}
                  placeholder="Logo URL"
                />
              </div>
            </FieldGroup>
          </SectionCard>
        </TabsContent>
        <TabsContent value="notifications">
          <SectionCard
            title="Bildirimler"
            description="Arayuz uyarilari"
            contentClassName="space-y-4"
          >
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Dusuk stok uyarilari</p>
              <p className="text-xs text-muted-foreground">
                Kritik stokta ust bar bildirimi
              </p>
            </div>
            <Switch
              checked={form.lowStockAlerts}
              onCheckedChange={(checked) =>
                updateField('lowStockAlerts', checked)
              }
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Vadesi gecen faturalar</p>
              <p className="text-xs text-muted-foreground">
                Gecikmis tahsilat bildirimi
              </p>
            </div>
            <Switch
              checked={form.overdueInvoiceAlerts}
              onCheckedChange={(checked) =>
                updateField('overdueInvoiceAlerts', checked)
              }
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Gun sonu ozet maili</p>
              <p className="text-xs text-muted-foreground">
                Gunluk ozet ve yonetim bilgilendirmesi
              </p>
            </div>
            <Switch
              checked={form.dailySummaryEmail}
              onCheckedChange={(checked) =>
                updateField('dailySummaryEmail', checked)
              }
            />
          </div>
          </SectionCard>
        </TabsContent>
        <TabsContent value="security" className="space-y-5">
          <SecurityPanel />
          <SectionCard
            title="Şifre değiştir"
            description="Şifreniz değiştiğinde tüm oturumlar kapatılır."
            contentClassName="space-y-4"
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="current-password">Mevcut şifre</FieldLabel>
                <Input
                  id="current-password"
                  type="password"
                  value={passwordForm.currentPassword}
                  onChange={(event) =>
                    updatePasswordField('currentPassword', event.target.value)
                  }
                />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="new-password">Yeni şifre (en az 12 karakter)</FieldLabel>
                  <Input
                    id="new-password"
                    type="password"
                    value={passwordForm.newPassword}
                    onChange={(event) =>
                      updatePasswordField('newPassword', event.target.value)
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="confirm-password">Yeni şifre (tekrar)</FieldLabel>
                  <Input
                    id="confirm-password"
                    type="password"
                    value={passwordForm.confirmPassword}
                    onChange={(event) =>
                      updatePasswordField('confirmPassword', event.target.value)
                    }
                  />
                </Field>
              </div>
            </FieldGroup>
            <div className="flex justify-end">
              <Button onClick={() => void handlePasswordChange()}>
                Şifreyi güncelle
              </Button>
            </div>
          </SectionCard>
        </TabsContent>
        {canManageSettings ? (
          <TabsContent value="users">
            <SectionCard
              title="Kullanici Yonetimi"
              description="ERP kullanicilari, roller ve aktiflik durumu"
              action={
                <Button onClick={openCreateUserDialog}>Yeni Kullanici</Button>
              }
              contentClassName="px-0"
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Ad</TableHead>
                    <TableHead>E-posta</TableHead>
                    <TableHead>Rol</TableHead>
                    <TableHead>Durum</TableHead>
                    <TableHead className="pr-6 text-right">Islem</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {usersLoading ? (
                    <TableRow>
                      <TableCell className="pl-6 text-muted-foreground" colSpan={5}>
                        Kullanicilar yukleniyor...
                      </TableCell>
                    </TableRow>
                  ) : users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell className="pl-6 font-medium">{user.name}</TableCell>
                      <TableCell className="text-muted-foreground">{user.email}</TableCell>
                      <TableCell>
                        <Badge variant={user.role === 'admin' ? 'success' : user.role === 'manager' ? 'info' : 'secondary'}>
                          {roleLabels[user.role]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={user.active ? 'success' : 'secondary'}>
                          {user.active ? 'Aktif' : 'Pasif'}
                        </Badge>
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditUserDialog(user)}
                          >
                            Duzenle
                          </Button>
                          {user.id !== currentUser?.id ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleDeleteUser(user)}
                            >
                              Sil
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>
          </TabsContent>
        ) : null}
      </Tabs>

      <Dialog open={canManageSettings && userDialogOpen} onOpenChange={setUserDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingUserId ? 'Kullaniciyi Duzenle' : 'Yeni Kullanici'}
            </DialogTitle>
            <DialogDescription>
              {editingSelf
                ? 'Kendi adınızı düzenleyebilirsiniz. Rolünüzü değiştiremez veya hesabınızı kapatamazsınız.'
                : 'ERP kullanıcısını ve rol bilgisini yönetin.'}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="user-name">Ad Soyad</FieldLabel>
              <Input
                id="user-name"
                value={userForm.name}
                onChange={(event) => updateUserField('name', event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="user-email">E-posta</FieldLabel>
              <Input
                id="user-email"
                value={userForm.email}
                onChange={(event) => updateUserField('email', event.target.value)}
                disabled={Boolean(editingUserId)}
              />
            </Field>
            {!editingUserId ? (
              <Field>
                <FieldLabel htmlFor="user-password">Sifre</FieldLabel>
                <Input
                  id="user-password"
                  type="password"
                  value={userForm.password}
                  onChange={(event) =>
                    updateUserField('password', event.target.value)
                  }
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel>Rol</FieldLabel>
              <Select
                value={userForm.role}
                disabled={editingSelf}
                onValueChange={(value) =>
                  updateUserField('role', value as ManagedUser['role'])
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accountRoles.map(role=><SelectItem key={role} value={role}>{roleLabels[role]}</SelectItem>)}
                </SelectContent>
              </Select>
              {isStaff(userForm.role)&&<p className="text-sm text-muted-foreground">{duties[userForm.role]}</p>}
            </Field>
            {editingUserId ? (
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium">Aktif Kullanici</p>
                  <p className="text-xs text-muted-foreground">
                    Pasif kullanicilar giris yapamaz.
                  </p>
                </div>
                <Switch
                  checked={userForm.active}
                  disabled={editingSelf}
                  onCheckedChange={(checked) => updateUserField('active', checked)}
                />
              </div>
            ) : null}
          </FieldGroup>
          <DialogFooter>
            <Button onClick={() => void handleSaveUser()}>
              {editingUserId ? 'Kaydet' : 'Kullanici Olustur'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
