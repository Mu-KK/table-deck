import {
  Activity,
  BadgeDollarSign,
  Bell,
  CalendarDays,
  ClipboardList,
  FileText,
  Gauge,
  KeyRound,
  LayoutGrid,
  List,
  PackageSearch,
  Search,
  TriangleAlert,
  UsersRound,
  WalletCards,
  type LucideIcon,
} from 'lucide-react'

import type { Page } from '../types'

function iconForPage(page: Page | undefined, label: string): LucideIcon {
  const key = `${page?.payload.layout_key ?? ''} ${page?.key ?? ''}`
  const title = `${page?.title ?? ''} ${label}`
  const normalized = `${key} ${title}`
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '')

  if (normalized.includes('summary') || normalized.includes('总结')) return LayoutGrid
  if (normalized.includes('barrier') || normalized.includes('障碍')) return TriangleAlert
  if (normalized.includes('keypart') || normalized.includes('关键件')) {
    return KeyRound
  }
  if (normalized.includes('productspec') || normalized.includes('产品规格')) return List
  if (normalized.includes('processroute') || normalized.includes('工艺路线')) return Search
  if (normalized.includes('marketanalysis') || normalized.includes('市场分析')) return Search
  if (normalized.includes('pnl') || normalized.includes('损益')) return Search
  if (normalized.includes('costanalysis') || normalized.includes('成本分析')) return Search
  if (normalized.includes('rdreminder') || normalized.includes('fabreminder')) return Bell
  if (normalized.includes('bomcost') || normalized.includes('bom成本')) return WalletCards
  if (normalized.includes('schedule') || normalized.includes('进度计划')) return CalendarDays
  if (normalized.includes('supplier') || normalized.includes('供应商')) return UsersRound
  if (normalized.includes('equipmentscoring') || normalized.includes('设备评估')) return Gauge
  if (normalized.includes('finalprice') || normalized.includes('最终价格')) return BadgeDollarSign
  if (normalized.includes('additionalinformation') || normalized.includes('补充信息')) return ClipboardList
  if (normalized.includes('budgetrelease') || normalized.includes('预算发布')) return Activity
  if (normalized.includes('bom')) return PackageSearch
  return FileText
}

export function PageTypeIcon({
  page,
  label = '',
  size = 12,
}: {
  page?: Page
  label?: string
  size?: number
}) {
  const Icon = iconForPage(page, label)
  return <Icon size={size} aria-hidden="true" data-page-type-icon="true" />
}
