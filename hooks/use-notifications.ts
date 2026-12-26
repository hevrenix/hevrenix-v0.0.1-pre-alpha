'use client'

import { useMemo } from 'react'
import { usePathname } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { Product } from '@/lib/data/products'
import { useAppSettings } from '@/hooks/use-app-settings'
import { useErpCollections } from '@/hooks/use-erp-store'
import { istanbulDate, needsStock } from '@/lib/data/follow-up'
import { formatDate } from '@/lib/ui-meta'

export type AppNotification = {
  id: string
  title: string
  description: string
  href: string
  time: string
  variant: 'info' | 'warning' | 'destructive' | 'success'
}

export function useNotifications() {
  const { settings } = useAppSettings()
  const pathname=usePathname()
  const counter=pathname==='/toptan-satis'||pathname==='/hizli-satis'
  const { invoices, products:catalog, tasks } = useErpCollections(!counter)
  const alerts=useQuery({
    queryKey:['products','low-stock-preview'],
    enabled:counter&&settings.lowStockAlerts,
    queryFn:({signal})=>api.get<Pick<Product,'id'|'status'|'name'|'unit'|'stock'|'reorderPoint'>[]>('/products/low-stock?preview=1',signal),
  })
  const products=counter?alerts.data:catalog
  const today = istanbulDate()

  return useMemo(() => {
    const nextNotifications: AppNotification[] = []

    if (settings.overdueInvoiceAlerts) {
      invoices
        .filter((invoice) => invoice.status === 'overdue' || (invoice.status === 'sent' && invoice.dueDate < today))
        .slice(0, 4)
        .forEach((invoice) => {
          nextNotifications.push({
            id: `invoice-${invoice.id}`,
            title: 'Vadesi geçen fatura',
            description: `${invoice.id} - ${invoice.customer}`,
            href: `/faturalar/${invoice.id}`,
            time: 'Vade · ' + formatDate(invoice.dueDate),
            variant: 'destructive',
          })
        })
    }

    if (settings.lowStockAlerts) {
      products?.filter(needsStock)
        .slice(0, 4)
        .forEach((product) => {
          nextNotifications.push({
            id: `stock-${product.id}`,
            title: 'Kritik stok',
            description: `${product.name} - ${product.stock} ${product.unit}`,
            href: `/urunler/${product.id}`,
            time: 'Kritik seviye · ' + product.reorderPoint + ' ' + product.unit,
            variant: 'warning',
          })
        })
    }

    tasks
      .filter((task) => !task.done && task.due && task.due <= today)
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 4)
      .forEach((task) => {
        nextNotifications.push({
          id: `task-${task.id}`,
          title: task.due === today ? 'Bugün tamamlanacak görev' : 'Geciken görev',
          description: [task.title, task.owner].filter(Boolean).join(' · '),
          href: `/gorevler#${task.id}`,
          time: 'Son tarih · ' + formatDate(task.due),
          variant: 'info',
        })
      })

    return nextNotifications
  }, [invoices, products, settings.lowStockAlerts, settings.overdueInvoiceAlerts, tasks, today])
}
