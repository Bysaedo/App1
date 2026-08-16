import type { Database } from '~~/types/database.types'

/**
 * Stock status and reorder maths.
 *
 * This is the arithmetic that decides what the venue buys. Getting it wrong
 * either strands money in overstock or leaves the bar dry mid-service, which is
 * the exact failure the app exists to prevent — hence CLAUDE.md listing it as
 * non-negotiable to test.
 *
 * The same rule is implemented in SQL inside generate_suggested_order(), so the
 * server can compute a whole order in one round trip. Two implementations of
 * one rule is a drift risk, so tests/db/suggested-order.test.ts asserts the two
 * agree on every case rather than trusting them to stay in step.
 *
 * Free of Nuxt and Supabase imports so it can be unit-tested directly.
 */

export type StockStatus = 'in-stock' | 'low' | 'out'

/** The subset of a product these calculations read. */
export interface ProductStockFields {
  current_stock: number
  par_min: number | null
  par_max: number | null
}

/** Compile-time proof the real row still satisfies the shape above. */
type ProductRow = Database['public']['Tables']['products']['Row']
type _AssertProductRowIsCompatible = ProductRow extends ProductStockFields ? true : never
const _assertProductRowIsCompatible: _AssertProductRowIsCompatible = true
void _assertProductRowIsCompatible

function isNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Stock state for a badge.
 *
 * "Out" is checked before "low" because it is both more urgent and more
 * precise: a product at zero with a par_min of six satisfies both tests, and
 * calling it merely low would understate it.
 *
 * Negative stock reads as out. It happens — an adjustment can push a product
 * below zero when the count was wrong — and treating it as anything else would
 * hide a real problem.
 *
 * Without par_min there is no threshold to be under, so a product with stock is
 * simply in stock. That is a product the user has not set up for reordering,
 * not a product that is fine.
 */
export function stockStatus(product: ProductStockFields): StockStatus {
  if (!isNumber(product.current_stock) || product.current_stock <= 0) return 'out'
  if (isNumber(product.par_min) && product.current_stock <= product.par_min) return 'low'
  return 'in-stock'
}

/**
 * Whether a product has fallen to or below its reorder point.
 *
 * "At or below" is deliberate: par_min is the level at which you reorder, not
 * the level you are allowed to drop under before reordering. A product sitting
 * exactly on par_min is due.
 */
export function needsReorder(product: ProductStockFields): boolean {
  if (!isNumber(product.par_min)) return false
  return isNumber(product.current_stock) && product.current_stock <= product.par_min
}

/**
 * How much to order to bring a product back up to par_max. Zero means no order.
 *
 * Returns zero, rather than throwing, when the maths cannot be done — a product
 * missing par values is simply one the user has not set up for reordering, and
 * a half-configured product should be quietly skipped, not allowed to break a
 * whole supplier's order.
 *
 * NOT rounded to whole or orderable units. CLAUDE.md's rule is to suggest and
 * let the user place: the honest answer to "how much do I need" is the exact
 * shortfall, and rounding it here would invent a policy (round up? to the pack
 * size? per supplier minimum?) that nobody has specified. The user edits the
 * number before placing the order.
 */
export function suggestedOrderQuantity(product: ProductStockFields): number {
  if (!needsReorder(product)) return 0
  if (!isNumber(product.par_max)) return 0

  const shortfall = product.par_max - product.current_stock
  // par_max >= par_min is a database constraint, so a product at or below
  // par_min cannot need a negative amount. Clamped anyway: this function must
  // never return something that would subtract stock if fed unconstrained data.
  return shortfall > 0 ? shortfall : 0
}
