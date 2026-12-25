'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Layers } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  useSidebar,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import { useAuth } from '@/hooks/use-auth'
import { navGroups } from '@/lib/nav'

export function CrmSidebar() {
  const { setOpenMobile } = useSidebar()
  const pathname = usePathname()
  const { currentUser, isManager } = useAuth()
  const visibleGroups = navGroups.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (['/muhasebe','/hizli-satis','/toptan-satis'].includes(item.href) && !isManager) return false
      if (['/ayarlar','/personel'].includes(item.href) && currentUser?.role !== 'admin') {
        return false
      }

      return true
    }),
  }))

  return (
    <Sidebar>
      <SidebarHeader className="border-b border-sidebar-border">
        <Link onClick={() => setOpenMobile(false)} href="/" className="flex items-center gap-2.5 h-12 px-2">
          <span className="flex size-8 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground shadow-sm">
            <Layers className="size-5" />
          </span>
          <span className="text-base font-semibold tracking-tight">Adakan ERP</span>
        </Link>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {visibleGroups.map((group) => (
          <SidebarGroup className="px-3" key={group.label}>
            {group.label !== 'Genel' && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const isActive =
                    item.href === '/'
                      ? pathname === '/'
                      : pathname.startsWith(item.href)

                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        className="h-9 data-[active=true]:font-semibold"
                        isActive={isActive}
                        tooltip={item.title}
                        render={
                          <Link
                            href={item.href}
                            onClick={() => setOpenMobile(false)}
                            aria-current={isActive ? 'page' : undefined}
                          >
                            <item.icon />
                            <span>{item.title}</span>
                          </Link>
                        }
                      />
                      {item.badge ? (
                        <SidebarMenuBadge>{item.badge}</SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  )
}
