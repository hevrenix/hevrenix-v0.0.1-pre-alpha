import {
  ArrowLeftRight,
  BarChart3,
  ScanBarcode,
  ContactRound,
  BookOpen,
  Building2,
  CheckSquare,
  FileText,
  Handshake,
  KanbanSquare,
  LayoutDashboard,
  Package,
  Receipt,
  ShoppingCart,
  Settings,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Boxes,
  type LucideIcon,
} from 'lucide-react'

export type NavItem = {
  title: string
  href: string
  icon: LucideIcon
  badge?: string
}

export type NavGroup = {
  label: string
  items: NavItem[]
}

export const navGroups: NavGroup[] = [
  {
    label: 'Genel',
    items: [
      { title: 'Genel Bakış', href: '/', icon: LayoutDashboard },
      { title: 'Toptan Satış', href: '/toptan-satis', icon: Boxes },
    ],
  },
  {
    label: 'Müşteri ilişkileri',
    items: [
      { title: 'Aday Müşteriler', href: '/leads', icon: UserPlus },
      { title: 'Müşteriler', href: '/musteriler', icon: Users },
      { title: 'Firmalar', href: '/firmalar', icon: Building2 },
      { title: 'Anlaşmalar', href: '/anlasmalar', icon: Handshake },
      { title: 'Satış Hunisi', href: '/pipeline', icon: KanbanSquare },
      { title: 'Görevler', href: '/gorevler', icon: CheckSquare },
    ],
  },
  {
    label: 'Ticari işlemler',
    items: [
      { title: 'Ürünler', href: '/urunler', icon: Package },
      { title: 'Hızlı Satış', href: '/hizli-satis', icon: ScanBarcode },
      { title: 'Stok', href: '/stok', icon: Warehouse },
      { title: 'Teklifler', href: '/teklifler', icon: FileText },
      { title: 'Faturalar', href: '/faturalar', icon: Receipt },
      { title: 'Satın Alma', href: '/satin-alma', icon: ShoppingCart },
      { title: 'Kasa & Banka', href: '/kasa-banka', icon: Wallet },
      { title: 'Cari Hesaplar', href: '/cari-hesaplar', icon: ArrowLeftRight },
    ],
  },
  {
    label: 'Analiz',
    items: [
      { title: 'Raporlar', href: '/raporlar', icon: BarChart3 },
      { title: 'Muhasebe', href: '/muhasebe', icon: BookOpen },
      { title: 'Personel', href: '/personel', icon: ContactRound },
      { title: 'Ayarlar', href: '/ayarlar', icon: Settings },
    ],
  },
]
