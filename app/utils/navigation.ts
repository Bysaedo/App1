import type { AppIconName } from '../components/AppIcon.vue'

export interface NavItem {
  label: string
  to: string
  icon: AppIconName
}

/** The five destinations. Defined once so the sidebar and the mobile drawer cannot drift. */
export const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Home', to: '/', icon: 'house' },
  { label: 'Inventory', to: '/inventory', icon: 'package' },
  { label: 'Orders', to: '/orders', icon: 'clipboard-list' },
  { label: 'Receive', to: '/receive', icon: 'truck' },
  { label: 'Suppliers', to: '/suppliers', icon: 'users' }
] as const

/**
 * Whether a nav destination should read as the current page.
 *
 * Computed explicitly rather than leaning on NuxtLink's `active-class`, for two
 * reasons. Home needs an exact match — under prefix matching every path begins
 * with "/", so Home would light up on every screen. Everything else needs prefix
 * matching, so that a future detail route like /inventory/123 still shows
 * Inventory as current.
 *
 * The `to + '/'` test matches on a segment boundary, so /inventory does not
 * claim a hypothetical /inventory-archive.
 */
export function isNavItemActive(currentPath: string, to: string): boolean {
  if (to === '/') return currentPath === '/'
  return currentPath === to || currentPath.startsWith(`${to}/`)
}
