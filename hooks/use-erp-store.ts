'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { api, ApiError, getSessionSignal } from '@/lib/api/client'
import { useCurrentAccounts } from '@/hooks/queries/use-current-accounts'
import { mapInvoice, useInvoices } from '@/hooks/queries/use-invoices'
import { useProducts } from '@/hooks/queries/use-products'
import {
  type AccountStatementRow,
  type CurrentAccount,
} from '@/lib/data/accounts'
import {
  type Company,
  type Contact,
  type Deal,
  type Lead,
  type Task,
} from '@/lib/data/crm'
import {
  type FinanceAccount,
  type Transaction,
} from '@/lib/data/finance'
import {
  warehouseUsage,
  type MovementType,
  type StockMovement,
  type Warehouse,
} from '@/lib/data/inventory'
import {
  invoiceStatusMeta,
  invoiceTotals,
  type Invoice,
} from '@/lib/data/invoices'
import {
  getStockStatus,
  productStatusMeta,
  type Product,
  type ProductStatus,
} from '@/lib/data/products'
import {
  purchaseStatusMeta,
  purchaseTotals,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type PurchaseOrderStatus,
} from '@/lib/data/purchases'
import {
  quotationStatusMeta,
  quotationTotals,
  type Quotation,
  type QuotationLine,
  type QuotationStatus,
} from '@/lib/data/quotations'
import { formatCurrency } from '@/lib/ui-meta'

type FinanceTransaction = Transaction & {
  currentAccountId?: string | null
  financeAccountId?: string | null
}

type StoreState = {
  hydrated: boolean
  error: string | null
  collectionErrors: Partial<Record<CollectionName, string>>
  products: Product[]
  productCategories: string[]
  invoices: Invoice[]
  quotations: Quotation[]
  purchases: PurchaseOrder[]
  currentAccounts: CurrentAccount[]
  tasks: Task[]
  stockMovements: StockMovement[]
  leads: Lead[]
  deals: Deal[]
  companies: Company[]
  contacts: Contact[]
  financeAccounts: Array<FinanceAccount & { active: boolean }>
  transactions: FinanceTransaction[]
  warehouses: Warehouse[]
}

type SearchModuleKey =
  | 'urunler'
  | 'faturalar'
  | 'teklifler'
  | 'satin-alma'
  | 'cari'
  | 'crm'
  | 'finans'

export type SearchResult = {
  id: string
  title: string
  subtitle: string
  href: string
  module: string
  moduleKey: SearchModuleKey
  badge?: string
  badgeVariant?:
    | 'default'
    | 'secondary'
    | 'destructive'
    | 'success'
    | 'warning'
    | 'info'
    | 'outline'
    | 'ghost'
  score: number
  searchableText: string
}

const initialProducts: Product[] = []
const initialInvoices: Invoice[] = []
const initialCurrentAccounts: CurrentAccount[] = []

const initialState: StoreState = {
  hydrated: false,
  error: null,
  collectionErrors: {},
  products: initialProducts,
  productCategories: [],
  invoices: initialInvoices,
  quotations: [],
  purchases: [],
  currentAccounts: initialCurrentAccounts,
  tasks: [],
  stockMovements: [],
  leads: [],
  deals: [],
  companies: [],
  contacts: [],
  financeAccounts: [],
  transactions: [],
  warehouses: [],
}

let storeState = initialState
let pendingRefresh: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit(nextState: StoreState) {
  storeState = nextState
  listeners.forEach((listener) => listener())
}

function resetStore() {
  pendingRefresh = null
  emit(initialState)
}

function setStoreState(nextState: StoreState | ((state: StoreState) => StoreState)) {
  emit(typeof nextState === 'function' ? nextState(storeState) : nextState)
}

function normalize(value: string) {
  return value
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

function joinMeta(...parts: Array<string | number | undefined>) {
  return parts.filter(Boolean).join(' - ')
}

function scoreMatch(query: string, searchableText: string) {
  if (!query) return 0

  const normalizedQuery = normalize(query)
  const normalizedText = normalize(searchableText)

  if (!normalizedText.includes(normalizedQuery)) {
    return 0
  }

  let score = normalizedQuery.length

  if (normalizedText.startsWith(normalizedQuery)) {
    score += 10
  }

  if (normalizedText.includes(` ${normalizedQuery}`)) {
    score += 4
  }

  return score
}

function asRecord(value: unknown) {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function mapProduct(item: unknown): Product {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    sku: String(raw.sku ?? ''),
    barcode: String(raw.barcode ?? ''),
    category: String(raw.category ?? ''),
    brand: String(raw.brand ?? ''),
    unit: String(raw.unit ?? 'Adet'),
    costPrice: Number(raw.costPrice ?? 0),
    supplierPrice: Number(raw.supplierPrice ?? raw.costPrice ?? 0),
    salePrice: Number(raw.salePrice ?? 0),
    taxRate: Number(raw.taxRate ?? 0),
    stock: Number(raw.stock ?? raw.totalStock ?? 0),
    reorderPoint: Number(raw.reorderPoint ?? 0),
    status: (raw.status ?? 'active') as ProductStatus,
    description: String(raw.description ?? ''),
    createdAt: String(raw.createdAt ?? new Date().toISOString()).slice(0, 10),
  }
}

function mapQuotationLine(line: unknown): QuotationLine {
  const raw = asRecord(line)
  return {
    productId: raw.productId ? String(raw.productId) : undefined,
    product: String(raw.product ?? ''),
    quantity: Number(raw.quantity ?? 0),
    unitPrice: Number(raw.unitPrice ?? 0),
    taxRate: Number(raw.taxRate ?? 0),
  }
}

function mapQuotation(item: unknown): Quotation {
  const raw = asRecord(item)
  return {
    currentAccountId: raw.currentAccountId ? String(raw.currentAccountId) : undefined,
    id: String(raw.id ?? ''),
    customer: String(raw.customer ?? ''),
    date: String(raw.date ?? ''),
    validUntil: String(raw.validUntil ?? ''),
    status: String(raw.status ?? 'draft') as QuotationStatus,
    lines: Array.isArray(raw.lines) ? raw.lines.map(mapQuotationLine) : [],
    note: String(raw.note ?? ''),
    relatedInvoice: raw.relatedInvoice ?? raw.convertedToInvoiceId ? String(raw.relatedInvoice ?? raw.convertedToInvoiceId) : undefined,
  }
}

function mapPurchaseLine(line: unknown): PurchaseOrderLine {
  const raw = asRecord(line)
  return {
    productId: raw.productId ? String(raw.productId) : undefined,
    id: raw.id ? String(raw.id) : undefined,
    product: String(raw.product ?? ''),
    qty: Number(raw.qty ?? raw.quantity ?? 0),
    unitPrice: Number(raw.unitPrice ?? 0),
    taxRate: Number(raw.taxRate ?? 0),
    receivedQty: Number(raw.receivedQty ?? 0),
  }
}

function mapPurchase(item: unknown): PurchaseOrder {
  const raw = asRecord(item)
  return {
    currentAccountId: raw.currentAccountId ? String(raw.currentAccountId) : undefined,
    warehouseId: raw.warehouseId ? String(raw.warehouseId) : undefined,
    id: String(raw.id ?? ''),
    supplier: String(raw.supplier ?? ''),
    orderDate: String(raw.orderDate ?? ''),
    expectedDate: String(raw.expectedDate ?? ''),
    status: String(raw.status ?? 'draft') as PurchaseOrderStatus,
    note: String(raw.note ?? ''),
    lines: Array.isArray(raw.lines) ? raw.lines.map(mapPurchaseLine) : [],
  }
}

function mapCurrentAccount(item: unknown): CurrentAccount {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    type: raw.type === 'supplier' ? 'supplier' : 'customer',
    taxNumber: String(raw.taxNumber ?? ''),
    city: String(raw.city ?? ''),
    phone: String(raw.phone ?? ''),
    email: String(raw.email ?? ''),
    balance: Number(raw.balance ?? 0),
    creditLimit: Number(raw.creditLimit ?? 0),
  }
}

function mapTask(item: unknown): Task {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    title: String(raw.title ?? ''),
    related: String(raw.related ?? ''),
    relatedType: (raw.relatedType ?? undefined) as Task['relatedType'],
    relatedId: raw.relatedId ? String(raw.relatedId) : undefined,
    due: String(raw.due ?? ''),
    priority: (raw.priority ?? 'medium') as Task['priority'],
    done: Boolean(raw.done),
    owner: String(raw.owner ?? ''),
  }
}

function mapMovement(item: unknown): StockMovement {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    productId: String(raw.productId ?? ''),
    warehouseId: String(raw.warehouseId ?? ''),
    date:
      typeof raw.date === 'string'
        ? raw.date.slice(0, 10)
        : String(raw.createdAt ?? '').slice(0, 10),
    qty: Number(raw.qty ?? 0),
    unit: String(raw.unit ?? ''),
    note: String(raw.note ?? ''),
    relatedDoc: raw.relatedDoc ?? raw.relatedDocId ? String(raw.relatedDoc ?? raw.relatedDocId) : undefined,
    product: String(raw.product ?? ''),
    sku: String(raw.sku ?? ''),
    type: (raw.type ?? 'in') as MovementType,
    warehouse: String(raw.warehouse ?? 'Merkez Depo'),
    user: String(raw.user ?? 'ERP Lite'),
  }
}

function mapLead(item: unknown): Lead {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    company: String(raw.company ?? ''),
    phone: String(raw.phone ?? ''),
    email: String(raw.email ?? ''),
    note: String(raw.note ?? ''),
    source: String(raw.source ?? ''),
    status: (raw.status ?? 'new') as Lead['status'],
    value: Number(raw.value ?? 0),
    owner: String(raw.owner ?? ''),
    createdAt: String(raw.createdAt ?? '').slice(0, 10),
  }
}

function mapFinanceAccount(item: unknown): FinanceAccount & { active: boolean } {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    type: raw.type === 'cash' ? 'cash' : 'bank',
    active: raw.active !== false,
    bankName: raw.bankName ? String(raw.bankName) : undefined,
    iban: raw.iban ? String(raw.iban) : undefined,
    currency: String(raw.currency ?? 'TRY'),
    balance: Number(raw.balance ?? 0),
  }
}

function mapTransaction(item: unknown): FinanceTransaction {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    date: String(raw.date ?? ''),
    description: String(raw.description ?? ''),
    category: String(raw.category ?? ''),
    account: String(raw.account ?? ''),
    type: raw.type === 'expense' ? 'expense' : 'income',
    amount: Number(raw.amount ?? 0),
    currentAccountId: raw.currentAccountId ? String(raw.currentAccountId) : undefined,
    financeAccountId: raw.financeAccountId ? String(raw.financeAccountId) : undefined,
  }
}

function mapWarehouse(item: unknown): Warehouse {
  const raw = asRecord(item)
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    location: String(raw.location ?? ''),
    manager: String(raw.manager ?? ''),
    capacity: Number(raw.capacity ?? 0),
    quantities: [],
    itemCount: 0,
    status: raw.active === false ? 'passive' : 'active',
  }
}

type CollectionResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

async function requestCollection<T>(
  label: string,
  promise: Promise<T>,
): Promise<CollectionResult<T>> {
  try {
    const resolved = await promise
    const data =
      resolved &&
      typeof resolved === 'object' &&
      'data' in (resolved as Record<string, unknown>)
        ? ((resolved as unknown as { data: T }).data as T)
        : resolved

    return { ok: true, data }
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? `${label}: ${error.message}` : `${label}: Veri alinamadi`,
    }
  }
}

type CollectionName = Exclude<keyof StoreState, 'hydrated' | 'error' | 'collectionErrors'>

export function refreshTradeStore(stock:boolean, cash:boolean) {
  if (!storeState.hydrated && !pendingRefresh) return Promise.resolve()
  const keys: CollectionName[] = []
  if (stock) keys.push('stockMovements')
  if (cash) keys.push('financeAccounts','transactions')
  return keys.length ? refreshStore(keys) : Promise.resolve()
}

async function refreshStore(only?: readonly CollectionName[] | 'initial') {
  const session = getSessionSignal()
  // A mutation may finish while an earlier snapshot is still loading.
  while (pendingRefresh) {
    await pendingRefresh
    session.throwIfAborted()
  }
  // A partial refresh can only clear errors for the collections it fetched.
  const collectionErrors = { ...storeState.collectionErrors }
  async function load(key: CollectionName, label: string, path: string, paged = false) {
    // These three collections already load through React Query on mount.
    const skip = only === 'initial' ? ['products', 'invoices', 'currentAccounts'].includes(key)
      : only && !only.includes(key)
    if (skip) return { ok: false as const, message: undefined }
    const result = await requestCollection(label, paged ? api.getAll<unknown>(path) : api.get<unknown[]>(path))
    if (result.ok) delete collectionErrors[key]
    else collectionErrors[key] = result.message
    return result
  }

  session.addEventListener('abort', resetStore, { once: true })
  pendingRefresh = (async () => {
    const [
      rawProducts,
      rawProductCategories,
      rawInvoices,
      rawQuotations,
      rawPurchases,
      rawCurrentAccounts,
      rawTasks,
      rawMovements,
      rawLeads,
      rawDeals,
      rawCompanies,
      rawContacts,
      rawFinanceAccounts,
      rawTransactions,
      rawWarehouses,
    ] = await Promise.all([
      load('products', 'Urunler', '/products', true),
      load('productCategories', 'Urun kategorileri', '/products/categories'),
      load('invoices', 'Faturalar', '/invoices', true),
      load('quotations', 'Teklifler', '/quotations', true),
      load('purchases', 'Satin alma', '/purchase-orders', true),
      load('currentAccounts', 'Cari hesaplar', '/current-accounts', true),
      load('tasks', 'Gorevler', '/crm/tasks', true),
      load('stockMovements', 'Stok hareketleri', '/stock/movements'),
      load('leads', 'Leads', '/crm/leads', true),
      load('deals', 'Anlasmalar', '/crm/deals', true),
      load('companies', 'Firmalar', '/crm/companies', true),
      load('contacts', 'Kontaklar', '/crm/contacts', true),
      load('financeAccounts', 'Kasa banka hesaplari', '/finance/accounts'),
      load('transactions', 'Finans hareketleri', '/finance/transactions', true),
      load('warehouses', 'Depolar', '/stock/warehouses'),
    ])

    if (session.aborted) return

    const errors = Object.values(collectionErrors)

    const currentAccounts = rawCurrentAccounts.ok
      ? rawCurrentAccounts.data.map(mapCurrentAccount)
      : storeState.currentAccounts
    const currentAccountMap = new Map(currentAccounts.map((account) => [account.id, account.name]))

    const financeAccounts = rawFinanceAccounts.ok
      ? rawFinanceAccounts.data.map(mapFinanceAccount)
      : storeState.financeAccounts

    const warehouses = rawWarehouses.ok
      ? rawWarehouses.data.map(mapWarehouse)
      : storeState.warehouses

    const warehouseMap = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]))
    const products = rawProducts.ok ? rawProducts.data.map(mapProduct) : storeState.products
    const productCategories = rawProductCategories.ok
      ? Array.from(
          new Set(
            rawProductCategories.data
              .map((item) => String(asRecord(item).name ?? ''))
              .filter((item): item is string => Boolean(item))
              .concat(products.map((product) => product.category).filter(Boolean)),
          ),
        ).sort((a, b) => a.localeCompare(b, 'tr'))
      : Array.from(
          new Set(
            storeState.productCategories.concat(
              products.map((product) => product.category).filter(Boolean),
            ),
          ),
        ).sort((a, b) => a.localeCompare(b, 'tr'))
    const transactions = rawTransactions.ok
      ? rawTransactions.data.map(mapTransaction)
      : storeState.transactions

    const companyRows = rawCompanies.ok ? rawCompanies.data : []
    const contactRows = rawContacts.ok ? rawContacts.data : []
    const dealRows = rawDeals.ok ? rawDeals.data : []
    const leadRows = rawLeads.ok ? rawLeads.data : []
    const movementRows = rawMovements.ok ? rawMovements.data : []
    const purchaseRows = rawPurchases.ok ? rawPurchases.data : []
    const invoiceRows = rawInvoices.ok ? rawInvoices.data : []
    const quotationRows = rawQuotations.ok ? rawQuotations.data : []
    const taskRows = rawTasks.ok ? rawTasks.data : []
    const companyNameById = new Map(
      (rawCompanies.ok ? companyRows : storeState.companies).map((company) => {
        const raw = asRecord(company)
        return [String(raw.id ?? ''), String(raw.name ?? '')] as const
      }),
    )

    const deals = rawDeals.ok
      ? dealRows.map((item) => {
          const raw = asRecord(item)
          return {
            id: String(raw.id ?? ''),
            title: String(raw.title ?? ''),
            customer:
              String(raw.customer ?? '') ||
              (raw.currentAccountId
                ? currentAccountMap.get(String(raw.currentAccountId)) ?? ''
                : ''),
            stage: (raw.stage ?? 'lead') as Deal['stage'],
            currentAccountId: raw.currentAccountId ? String(raw.currentAccountId) : undefined,
            note: String(raw.note ?? ''),
            value: Number(raw.value ?? 0),
            owner: String(raw.owner ?? ''),
            closeDate: String(raw.closeDate ?? ''),
          }
        })
      : storeState.deals

    const contacts = rawContacts.ok
      ? contactRows.map((item) => {
          const raw = asRecord(item)
          return {
            id: String(raw.id ?? ''),
            name: String(raw.name ?? ''),
            title: String(raw.title ?? ''),
            companyId: raw.companyId ? String(raw.companyId) : undefined,
            company: raw.companyId ? companyNameById.get(String(raw.companyId)) ?? '' : '',
            note: String(raw.note ?? ''),
            email: String(raw.email ?? ''),
            phone: String(raw.phone ?? ''),
          }
        })
      : storeState.contacts

    const contactCount = new Map<string, number>()
    const openDealCount = new Map<string, number>()
    for (const { companyId } of contacts) {
      if (companyId) contactCount.set(companyId, (contactCount.get(companyId) ?? 0) + 1)
    }
    for (const { currentAccountId, stage } of deals) {
      if (currentAccountId && stage !== 'won' && stage !== 'lost') {
        openDealCount.set(currentAccountId, (openDealCount.get(currentAccountId) ?? 0) + 1)
      }
    }
    const companies = rawCompanies.ok
      ? companyRows.map((item) => {
          const raw = asRecord(item)
          const id = String(raw.id ?? '')
          const currentAccountId = raw.currentAccountId ? String(raw.currentAccountId) : undefined
          return {
            id,
            name: String(raw.name ?? ''),
            currentAccountId,
            sector: String(raw.sector ?? ''),
            city: String(raw.city ?? ''),
            phone: String(raw.phone ?? ''),
            email: String(raw.email ?? ''),
            website: String(raw.website ?? ''),
            contacts: contactCount.get(id) ?? 0,
            openDeals: currentAccountId ? openDealCount.get(currentAccountId) ?? 0 : 0,
          }
        })
      : storeState.companies

    const stockMovements = rawMovements.ok
      ? movementRows.map(item => {
          const raw = asRecord(item)
          const movement = mapMovement(raw)
          return {
            ...movement,
            warehouse: String(raw.warehouse ?? '') || warehouseMap.get(movement.warehouseId)?.name || 'Depo belirtilmedi',
          }
        })
      : storeState.stockMovements
    const usage = rawMovements.ok || rawWarehouses.ok ? warehouseUsage(stockMovements) : null

    setStoreState({
      hydrated: true,
      collectionErrors,
      error: errors.length ? errors.join(' | ') : null,
      products,
      productCategories,
      invoices: rawInvoices.ok ? invoiceRows.map(mapInvoice) : storeState.invoices,
      quotations: rawQuotations.ok
        ? quotationRows.map(mapQuotation)
        : storeState.quotations,
      purchases: rawPurchases.ok ? purchaseRows.map(mapPurchase) : storeState.purchases,
      currentAccounts,
      tasks: rawTasks.ok ? taskRows.map(mapTask) : storeState.tasks,
      stockMovements,
      leads: rawLeads.ok ? leadRows.map(mapLead) : storeState.leads,
      deals,
      companies,
      contacts,
      financeAccounts,
      transactions,
      warehouses: usage ? warehouses.map(row => ({
        ...row, ...(usage.get(row.id) ?? { quantities: [], itemCount: 0 }),
      })) : warehouses,
    })
  })()
    .catch((error) => {
      if (session.aborted) return
      setStoreState((current) => ({
        ...current,
        hydrated: true,
        error: error instanceof Error ? error.message : 'Veri alinamadi',
      }))
    })
    .finally(() => {
      if (!session.aborted) pendingRefresh = null
    })

  return pendingRefresh
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function createProductAction(payload: {
  name: string
  sku: string
  barcode: string
  category: string
  brand: string
  unit: string
  costPrice: number
  supplierPrice: number
  salePrice: number
  taxRate: number
  stock: number
  reorderPoint: number
  description: string
  status?: ProductStatus
}) {
  const created = await api.post<unknown>('/products', {
    name: payload.name,
    sku: payload.sku,
    barcode: payload.barcode,
    category: payload.category,
    brand: payload.brand,
    unit: payload.unit,
    costPrice: payload.costPrice,
    openingStock: payload.stock,
    salePrice: payload.salePrice,
    taxRate: payload.taxRate,
    reorderPoint: payload.reorderPoint,
    description: payload.description,
    status: payload.status ?? 'active',
  })

  await refreshStore(['products', 'productCategories', 'stockMovements'])
  const rawCreated = asRecord(created)
  return (
    storeState.products.find((product) => product.id === String(rawCreated.id ?? '')) ??
    mapProduct(created)
  )
}

async function updateProductAction(
  id: string,
  payload: Partial<Omit<Product, 'id' | 'createdAt'> & { status: ProductStatus }>,
) {
  const current = storeState.products.find((product) => product.id === id)

  await api.put(`/products/${id}`, {
    name: payload.name,
    sku: payload.sku,
    barcode: payload.barcode,
    category: payload.category,
    brand: payload.brand,
    unit: payload.unit,
    costPrice: payload.costPrice,
    salePrice: payload.salePrice,
    taxRate: payload.taxRate,
    reorderPoint: payload.reorderPoint,
    description: payload.description,
    status: payload.status,
    stockAdjustment: current && payload.stock != null && payload.stock !== current.stock
      ? { expectedStock: current.stock, newStock: payload.stock }
      : undefined,
  })

  await refreshStore(['products', 'productCategories', 'stockMovements'])
  return storeState.products.find((product) => product.id === id)
}

async function createProductCategoryAction(name: string) {
  const trimmedName = name.trim()
  if (!trimmedName) {
    return null
  }

  await api.post('/products/categories', { name: trimmedName })
  await refreshStore(['productCategories'])
  return (
    storeState.productCategories.find((category) => category === trimmedName) ??
    trimmedName
  )
}

async function createWarehouseAction(name: string) {
  const created = await api.post<{ id: string }>('/stock/warehouses', { name: name.trim() })
  await refreshStore(['warehouses'])
  return created
}

async function addStockMovementAction(payload: {
  barcode?: string
  productId?: string
  product?: string
  warehouseId?: string
  destinationWarehouseId?: string
  warehouse?: string
  type: MovementType
  qty: number
  date?: string
  note: string
  relatedDoc?: string
}) {
  const product =
    payload.productId
      ? storeState.products.find((item) => item.id === payload.productId)
      : storeState.products.find((item) => item.name === payload.product)

  if (!product) {
    return null
  }

  const movement = await api.post<unknown>('/stock/movements', {
    productId: product.id,
    warehouseId: payload.warehouseId,
    destinationWarehouseId: payload.destinationWarehouseId,
    barcode: payload.barcode,
    type: payload.type,
    qty: payload.qty,
    note: payload.note,
    unitCost: product.costPrice,
  })

  await refreshStore(['stockMovements'])
  const rawMovement = asRecord(movement)
  return mapMovement({
    ...rawMovement,
    product: product.name,
    sku: product.sku,
    warehouse: payload.warehouse ?? 'Merkez Depo',
    relatedDoc: payload.relatedDoc,
    date: payload.date,
  })
}

type QuotationDraft = Omit<Quotation, 'id' | 'status' | 'relatedInvoice'>

async function createQuotationAction(payload: QuotationDraft) {
  const created = await api.post<{ id: string }>('/quotations', { ...payload, status: 'draft' })
  await refreshStore(['quotations'])
  return created
}

async function updateQuotationAction(id: string, payload: QuotationDraft | { status: QuotationStatus }) {
  const body = 'status' in payload ? payload : {
    ...payload, currentAccountId: payload.currentAccountId ?? null,
  }
  const saved = await api.put<{ id: string }>(`/quotations/${id}`, body)
  await refreshStore(['quotations'])
  return saved
}

async function updateQuotationStatusAction(id: string, status: QuotationStatus) {
  return updateQuotationAction(id, { status })
}

async function convertQuotationToInvoiceAction(quotationId: string) {
  const result = await api.post<{ invoiceId: string }>(`/quotations/${quotationId}/convert-to-invoice`, {})
  await refreshStore(['quotations', 'stockMovements'])
  return { id: result.invoiceId }
}

type InvoiceDraft = Omit<Invoice, 'id' | 'status'> & { status?: 'draft' }

async function saveInvoiceDraft(payload: InvoiceDraft, id?: string) {
  const { currentAccountId, relatedQuotation, ...draft } = payload
  const body = {
    ...draft,
    status: 'draft',
    // An explicit null clears the previous customer link when switching to free text.
    currentAccountId: currentAccountId ?? null,
    relatedQuotationId: id ? relatedQuotation : undefined,
  }
  const saved = id
    ? await api.put<{ id: string }>(`/invoices/${id}`, body)
    : await api.post<{ id: string }>('/invoices', body)
  if (!saved?.id) throw new Error('Kayıt doğrulanamadı. Fatura listesini kontrol edin.')

  await refreshStore(['stockMovements'])
  // A failed list reload must not turn a confirmed write into a second submission.
  return saved
}

function createInvoiceAction(payload: InvoiceDraft) {
  return saveInvoiceDraft(payload)
}

function updateInvoiceAction(id: string, payload: InvoiceDraft) {
  return saveInvoiceDraft(payload, id)
}

async function updateInvoiceStatusAction(id: string, status: Invoice['status'], financeAccountId?: string) {
  const updated = await api.put<{ id: string; status: Invoice['status'] }>(`/invoices/${id}/status`, { status, financeAccountId })
  await refreshStore(status === 'paid' ? ['financeAccounts', 'transactions'] : ['stockMovements'])
  return updated
}

async function createPurchaseOrderAction(payload: Omit<PurchaseOrder, 'id' | 'status'>) {
  const { lines, ...header } = payload
  const created = await api.post<{ id: string }>('/purchase-orders', {
    ...header,
    status: 'ordered',
    lines: lines.map(({ productId, product, qty, unitPrice, taxRate }) =>
      ({ productId, product, quantity: qty, unitPrice, taxRate })),
  })
  await refreshStore(['purchases'])
  return created
}

async function cancelPurchaseOrderAction(id: string) {
  try {
    const saved = await api.put<{ id: string; status: PurchaseOrderStatus }>(`/purchase-orders/${id}/status`, { status: 'cancelled' })
    await refreshStore(['purchases'])
    return saved
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) await refreshStore(['purchases', 'stockMovements'])
    throw error
  }
}

async function receivePurchaseOrderAction(
  id: string,
  lines: Array<{ lineId: string; receivedQty: number }>,
) {
  await api.post(`/purchase-orders/${id}/receive`, { lines })
  await refreshStore(['purchases', 'stockMovements'])
  return storeState.purchases.find((purchase) => purchase.id === id) ?? null
}

async function createCurrentAccountAction(payload: Omit<CurrentAccount, 'id' | 'balance'> & { balance?: 0 }) {
  const account = await api.post<CurrentAccount>('/current-accounts', {
    name: payload.name,
    type: payload.type,
    taxNumber: payload.taxNumber,
    city: payload.city,
    phone: payload.phone,
    email: payload.email,
    creditLimit: payload.creditLimit,
  })

  await refreshStore(['currentAccounts'])
  return storeState.currentAccounts.find((row) => row.id === account.id) ?? mapCurrentAccount(account)
}

async function updateCurrentAccountAction(
  id: string,
  payload: Partial<Omit<CurrentAccount, 'id' | 'balance'>>,
) {
  await api.put(`/current-accounts/${id}`, {
    name: payload.name,
    type: payload.type,
    taxNumber: payload.taxNumber,
    city: payload.city,
    phone: payload.phone,
    email: payload.email,
    creditLimit: payload.creditLimit,
  })

  await refreshStore(['currentAccounts'])
  return storeState.currentAccounts.find((account) => account.id === id)
}

async function deleteCurrentAccountAction(id: string) {
  await api.delete(`/current-accounts/${id}`)
  await refreshStore(['currentAccounts'])
}

async function createFinanceAccountAction(payload: Omit<FinanceAccount, 'id' | 'balance'>) {
  const created = mapFinanceAccount(await api.post('/finance/accounts', payload))
  await refreshStore(['financeAccounts'])
  return storeState.financeAccounts.find((account) => account.id === created.id) ?? created
}

async function createTransactionAction(payload: {
  date: string
  description: string
  category: string
  financeAccountId: string
  type: 'income' | 'expense'
  amount: number
  currentAccountId?: string | null
}) {
  const created = await api.post<{ id: string }>('/finance/transactions', {
    date: payload.date,
    description: payload.description,
    category: payload.category,
    financeAccountId: payload.financeAccountId,
    type: payload.type,
    amount: payload.amount,
    currentAccountId: payload.currentAccountId ?? undefined,
  })

  await refreshStore(['transactions', 'financeAccounts'])
  return storeState.transactions.find((row) => row.id === created.id) ?? mapTransaction(created)
}

async function createTaskAction(payload: Omit<Task, 'id' | 'done'> & { done?: boolean }) {
  const createdTask = await api.post<unknown>('/crm/tasks', {
    title: payload.title,
    related: payload.related,
    relatedType: payload.relatedType,
    relatedId: payload.relatedId,
    due: payload.due,
    priority: payload.priority,
    owner: payload.owner,
    done: payload.done ?? false,
  })
  await refreshStore(['tasks'])
  const rawCreated = asRecord(createdTask)
  return (
    storeState.tasks.find((task) => task.id === String(rawCreated.id ?? '')) ??
    mapTask(createdTask)
  )
}

async function toggleTaskAction(id: string) {
  await api.patch(`/crm/tasks/${id}/toggle`, {})
  await refreshStore(['tasks'])
  return storeState.tasks.find((task) => task.id === id)
}

async function deleteTaskAction(id: string) {
  await api.delete(`/crm/tasks/${id}`)
  await refreshStore(['tasks'])
}

function getStatementByAccountId(
  transactions: FinanceTransaction[],
  accountId: string,
) {
  const accountTransactions = transactions
    .filter((transaction) => transaction.currentAccountId === accountId)
    .sort((a, b) => a.date.localeCompare(b.date))

  let balance = 0
  return accountTransactions.map<AccountStatementRow>((transaction) => {
    const debit = transaction.type === 'income' ? transaction.amount : 0
    const credit = transaction.type === 'expense' ? transaction.amount : 0
    balance += debit - credit
    return {
      id: transaction.id,
      date: transaction.date,
      description: transaction.description,
      debit,
      credit,
      balance,
    }
  })
}

export function useErpCollections(loadProducts=true) {
  const state = useSyncExternalStore(subscribe, () => storeState, () => initialState)
  const session = getSessionSignal()
  const queryClient = useQueryClient()
  const { data: queryProducts = initialProducts, isLoading: productsLoading } = useProducts(loadProducts)
  const { data: queryInvoices = initialInvoices, isLoading: invoicesLoading } = useInvoices()
  const {
    data: queryCurrentAccounts = initialCurrentAccounts,
    isLoading: currentAccountsLoading,
  } = useCurrentAccounts()

  useEffect(() => {
    if (!session.aborted && !storeState.hydrated && !pendingRefresh) {
      void refreshStore('initial')
    }
  }, [session])

  useEffect(() => {
    if (session.aborted) return
    setStoreState((current) => ({
      ...current,
      products: queryProducts,
      invoices: queryInvoices,
      currentAccounts: queryCurrentAccounts,
    }))
  }, [
    session,
    queryCurrentAccounts,
    queryInvoices,
    queryProducts,
  ])

  const linkedDeals = useMemo(() => {
    const names = new Map(queryCurrentAccounts.map(account => [account.id, account.name]))
    return state.deals.map(deal => deal.currentAccountId
      ? { ...deal, customer: names.get(deal.currentAccountId) ?? deal.currentAccountId }
      : deal)
  }, [state.deals, queryCurrentAccounts])

  const mergedState = useMemo(
    () => ({
      ...state,
      deals: linkedDeals,
      products: queryProducts,
      invoices: queryInvoices,
      currentAccounts: queryCurrentAccounts,
      hydrated: state.hydrated && !productsLoading && !invoicesLoading && !currentAccountsLoading,
    }),
    [
      state,
      linkedDeals,
      queryProducts,
      queryInvoices,
      queryCurrentAccounts,
      productsLoading,
      invoicesLoading,
      currentAccountsLoading,
    ],
  )

  return useMemo(() => {
    async function withStockRefresh<T>(action: () => Promise<T>): Promise<T> {
      session.throwIfAborted()
      try {
        const result = await action()
        session.throwIfAborted()
        await queryClient.invalidateQueries({ queryKey: ['products'] })
        return result
      } catch (error) {
        if (!session.aborted && error instanceof ApiError && error.status === 409) {
          await Promise.all([
            refreshStore(['stockMovements', 'purchases']),
            queryClient.invalidateQueries({ queryKey: ['products'] }),
          ])
        }
        throw error
      }
    }

    return {
      ...mergedState,
      refresh: () => refreshStore(),
      refreshCrm: (kind?: 'leads' | 'tasks' | 'deals' | 'companies' | 'contacts') =>
        refreshStore(!kind ? ['tasks', 'leads', 'deals', 'companies', 'contacts']
          : kind === 'leads' || kind === 'tasks' ? [kind] : ['deals', 'companies', 'contacts']),
      refreshQuotations: () => refreshStore(['quotations']),
      refreshInventory: () => refreshStore(['stockMovements', 'warehouses']),
      refreshPurchases: () => refreshStore(['purchases', 'warehouses']),
      refreshFinance: () => refreshStore(['financeAccounts', 'transactions']),
      getProductById: (id: string) =>
        mergedState.products.find((product) => product.id === id),
      getInvoiceById: (id: string) =>
        mergedState.invoices.find((invoice) => invoice.id === id),
      getQuotationById: (id: string) =>
        mergedState.quotations.find((quotation) => quotation.id === id),
      getPurchaseById: (id: string) =>
        mergedState.purchases.find((purchase) => purchase.id === id),
      getCurrentAccountById: (id: string) =>
        mergedState.currentAccounts.find((account) => account.id === id),
      getStatementByAccountId: (accountId: string) =>
        getStatementByAccountId(mergedState.transactions, accountId),
      createProduct: (...args: Parameters<typeof createProductAction>) =>
        withStockRefresh(() => createProductAction(...args)),
      createProductCategory: createProductCategoryAction,
      createWarehouse: createWarehouseAction,
      updateProduct: (...args: Parameters<typeof updateProductAction>) =>
        withStockRefresh(() => updateProductAction(...args)),
      addStockMovement: (...args: Parameters<typeof addStockMovementAction>) =>
        withStockRefresh(() => addStockMovementAction(...args)),
      createInvoice: async (...args: Parameters<typeof createInvoiceAction>) => {
        const result = await createInvoiceAction(...args)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['invoices'] }),
          queryClient.invalidateQueries({ queryKey: ['products'] }),
          queryClient.invalidateQueries({ queryKey: ['current-accounts'] }),
        ])
        return result
      },
      updateInvoice: async (...args: Parameters<typeof updateInvoiceAction>) => {
        const result = await updateInvoiceAction(...args)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['invoices'] }),
          queryClient.invalidateQueries({ queryKey: ['products'] }),
          queryClient.invalidateQueries({ queryKey: ['current-accounts'] }),
        ])
        return result
      },
      updateInvoiceStatus: async (...args: Parameters<typeof updateInvoiceStatusAction>) => {
        const result = await updateInvoiceStatusAction(...args)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['invoices'] }),
          queryClient.invalidateQueries({ queryKey: ['products'] }),
          queryClient.invalidateQueries({ queryKey: ['current-accounts'] }),
        ])
        return result
      },
      createQuotation: createQuotationAction,
      updateQuotation: updateQuotationAction,
      updateQuotationStatus: updateQuotationStatusAction,
      convertQuotationToInvoice: async (
        ...args: Parameters<typeof convertQuotationToInvoiceAction>
      ) => {
        const result = await convertQuotationToInvoiceAction(...args)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['invoices'] }),
          queryClient.invalidateQueries({ queryKey: ['products'] }),
          queryClient.invalidateQueries({ queryKey: ['current-accounts'] }),
        ])
        return result
      },
      createPurchaseOrder: createPurchaseOrderAction,
      cancelPurchaseOrder: cancelPurchaseOrderAction,
      receivePurchaseOrder: (...args: Parameters<typeof receivePurchaseOrderAction>) =>
        withStockRefresh(() => receivePurchaseOrderAction(...args)),
      createCurrentAccount: async (...args: Parameters<typeof createCurrentAccountAction>) => {
        const result = await createCurrentAccountAction(...args)
        await queryClient.invalidateQueries({ queryKey: ['current-accounts'] })
        return result
      },
      updateCurrentAccount: async (...args: Parameters<typeof updateCurrentAccountAction>) => {
        const result = await updateCurrentAccountAction(...args)
        await queryClient.invalidateQueries({ queryKey: ['current-accounts'] })
        return result
      },
      deleteCurrentAccount: async (...args: Parameters<typeof deleteCurrentAccountAction>) => {
        const result = await deleteCurrentAccountAction(...args)
        await queryClient.invalidateQueries({ queryKey: ['current-accounts'] })
        return result
      },
      createFinanceAccount: createFinanceAccountAction,
      createTransaction: async (...args: Parameters<typeof createTransactionAction>) => {
        const result = await createTransactionAction(...args)
        await queryClient.invalidateQueries({ queryKey: ['current-accounts'] })
        return result
      },
      createTask: createTaskAction,
      toggleTask: toggleTaskAction,
      deleteTask: deleteTaskAction,
    }
  }, [mergedState, queryClient, session])
}

export function useErpSearchResults(query: string) {
  const {
    companies,
    contacts,
    currentAccounts,
    deals,
    financeAccounts,
    invoices,
    leads,
    products,
    purchases,
    quotations,
    stockMovements,
    tasks,
    transactions,
  } = useErpCollections()

  return useMemo(() => {
    const productResults: SearchResult[] = products.map((product) => {
      const stockMeta = getStockStatus(product)
      const statusMeta = productStatusMeta[product.status]

      return {
        id: product.id,
        title: product.name,
        subtitle: joinMeta(product.sku, product.brand, product.category),
        href: `/urunler/${product.id}`,
        module: 'Urunler',
        moduleKey: 'urunler',
        badge: `${stockMeta.label} / ${statusMeta.label}`,
        badgeVariant: stockMeta.variant,
        score: 0,
        searchableText: [
          product.id,
          product.name,
          product.sku,
          product.barcode,
          product.brand,
          product.category,
          product.description,
        ].join(' '),
      }
    })

    const invoiceResults: SearchResult[] = invoices.map((invoice) => {
      const total = invoiceTotals(invoice.lines).total
      const meta = invoiceStatusMeta[invoice.status]

      return {
        id: invoice.id,
        title: invoice.id,
        subtitle: joinMeta(invoice.customer, formatCurrency(total)),
        href: `/faturalar/${invoice.id}`,
        module: 'Faturalar',
        moduleKey: 'faturalar',
        badge: meta.label,
        badgeVariant: meta.variant,
        score: 0,
        searchableText: [
          invoice.id,
          invoice.customer,
          invoice.note,
          invoice.relatedQuotation ?? '',
          ...invoice.lines.map((line) => line.product),
        ].join(' '),
      }
    })

    const quotationResults: SearchResult[] = quotations.map((quotation) => {
      const total = quotationTotals(quotation.lines).total
      const meta = quotationStatusMeta[quotation.status]

      return {
        id: quotation.id,
        title: quotation.id,
        subtitle: joinMeta(quotation.customer, formatCurrency(total)),
        href: `/teklifler/${quotation.id}`,
        module: 'Teklifler',
        moduleKey: 'teklifler',
        badge: meta.label,
        badgeVariant: meta.variant,
        score: 0,
        searchableText: [
          quotation.id,
          quotation.customer,
          quotation.note,
          quotation.relatedInvoice ?? '',
          ...quotation.lines.map((line) => line.product),
        ].join(' '),
      }
    })

    const purchaseResults: SearchResult[] = purchases.map((purchase) => {
      const total = purchaseTotals(purchase.lines).total
      const meta = purchaseStatusMeta[purchase.status]

      return {
        id: purchase.id,
        title: purchase.id,
        subtitle: joinMeta(purchase.supplier, formatCurrency(total)),
        href: `/satin-alma/${purchase.id}`,
        module: 'Satin Alma',
        moduleKey: 'satin-alma',
        badge: meta.label,
        badgeVariant: meta.variant,
        score: 0,
        searchableText: [
          purchase.id,
          purchase.supplier,
          purchase.note,
          ...purchase.lines.map((line) => line.product),
        ].join(' '),
      }
    })

    const accountResults: SearchResult[] = currentAccounts.map((account) => ({
      id: account.id,
      title: account.name,
      subtitle: joinMeta(
        account.taxNumber,
        account.city,
        formatCurrency(account.balance),
      ),
      href: `/cari-hesaplar#${account.id}`,
      module: 'Cari Hesaplar',
      moduleKey: 'cari',
      badge: account.type === 'customer' ? 'Musteri' : 'Tedarikci',
      badgeVariant: account.type === 'customer' ? 'success' : 'warning',
      score: 0,
      searchableText: [
        account.id,
        account.name,
        account.taxNumber,
        account.city,
        account.phone,
        account.email,
      ].join(' '),
    }))

    const leadResults: SearchResult[] = leads.map((lead) => ({
      id: lead.id,
      title: lead.name,
      subtitle: joinMeta(lead.company, formatCurrency(lead.value)),
      href: `/leads#${lead.id}`,
      module: 'CRM',
      moduleKey: 'crm',
      badge: 'Lead',
      badgeVariant: 'info',
      score: 0,
      searchableText: [lead.id, lead.name, lead.company, lead.source, lead.owner].join(
        ' ',
      ),
    }))

    const dealResults: SearchResult[] = deals.map((deal) => ({
      id: deal.id,
      title: deal.title,
      subtitle: joinMeta(deal.customer, formatCurrency(deal.value)),
      href: `/anlasmalar#${deal.id}`,
      module: 'CRM',
      moduleKey: 'crm',
      badge: 'Anlasma',
      badgeVariant: 'success',
      score: 0,
      searchableText: [deal.id, deal.title, deal.customer, deal.owner, deal.stage].join(
        ' ',
      ),
    }))

    const companyResults: SearchResult[] = companies.map((company) => ({
      id: company.id,
      title: company.name,
      subtitle: joinMeta(company.sector, company.city),
      href: `/firmalar#${company.id}`,
      module: 'CRM',
      moduleKey: 'crm',
      badge: 'Firma',
      badgeVariant: 'secondary',
      score: 0,
      searchableText: [company.id, company.name, company.sector, company.city, company.email, company.phone, company.website].join(
        ' ',
      ),
    }))

    const contactResults: SearchResult[] = contacts.map((contact) => ({
      id: contact.id,
      title: contact.name,
      subtitle: joinMeta(contact.company, contact.title),
      href: `/musteriler#${contact.id}`,
      module: 'CRM',
      moduleKey: 'crm',
      badge: 'Kontak',
      badgeVariant: 'outline',
      score: 0,
      searchableText: [
        contact.id,
        contact.name,
        contact.company,
        contact.title,
        contact.email,
        contact.phone,
      ].join(' '),
    }))

    const taskResults: SearchResult[] = tasks.map((task) => ({
      id: task.id,
      title: task.title,
      subtitle: joinMeta(task.related, task.owner),
      href: `/gorevler#${task.id}`,
      module: 'CRM',
      moduleKey: 'crm',
      badge: task.done ? 'Tamamlandi' : 'Acik',
      badgeVariant: task.done ? 'success' : 'warning',
      score: 0,
      searchableText: [task.id, task.title, task.related, task.owner, task.priority].join(
        ' ',
      ),
    }))

    const transactionResults: SearchResult[] = transactions.map((transaction) => ({
      id: transaction.id,
      title: transaction.description,
      subtitle: joinMeta(transaction.account, formatCurrency(transaction.amount)),
      href: `/kasa-banka#${transaction.id}`,
      module: 'Finans',
      moduleKey: 'finans',
      badge: transaction.type === 'income' ? 'Gelir' : 'Gider',
      badgeVariant: transaction.type === 'income' ? 'success' : 'destructive',
      score: 0,
      searchableText: [
        transaction.id,
        transaction.description,
        transaction.account,
        transaction.category,
      ].join(' '),
    }))

    const movementResults: SearchResult[] = stockMovements.map((movement) => ({
      id: movement.id,
      title: movement.product,
      subtitle: joinMeta(movement.relatedDoc ?? movement.note, `${movement.qty} adet`),
      href: `/stok#${movement.id}`,
      module: 'Stok',
      moduleKey: 'urunler',
      badge: movement.type,
      badgeVariant:
        movement.type === 'in'
          ? 'success'
          : movement.type === 'out'
            ? 'destructive'
            : movement.type === 'transfer'
              ? 'info'
              : 'warning',
      score: 0,
      searchableText: [
        movement.id,
        movement.product,
        movement.sku,
        movement.note,
        movement.relatedDoc ?? '',
      ].join(' '),
    }))

    const allResults = [
      ...productResults,
      ...invoiceResults,
      ...quotationResults,
      ...purchaseResults,
      ...accountResults,
      ...leadResults,
      ...dealResults,
      ...companyResults,
      ...contactResults,
      ...taskResults,
      ...transactionResults,
      ...movementResults,
    ]
    const normalizedQuery = normalize(query)

    if (!normalizedQuery) {
      return []
    }

    return allResults
      .map((item) => ({
        ...item,
        score: scoreMatch(normalizedQuery, item.searchableText),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'tr'))
  }, [
    companies,
    contacts,
    currentAccounts,
    deals,
    financeAccounts,
    invoices,
    leads,
    products,
    purchases,
    query,
    quotations,
    stockMovements,
    tasks,
    transactions,
  ])
}
