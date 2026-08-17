import type { Database } from '~~/types/database.types'

/**
 * Unit-of-measure conversion. The single place that knows how a product's own
 * fields translate between the unit it is counted in and the units it is used in.
 *
 * The rule from CLAUDE.md that shapes all of this: never hardcode shots per
 * bottle. A 750ml bottle poured at 1.5oz and a 1750ml bottle poured at 2oz are
 * different numbers, and both are derivable from fields the product already
 * carries. Anything hardcoded here would be wrong for some venue's stock.
 *
 * Deliberately free of Nuxt and Supabase imports — it is plain arithmetic over
 * plain data, so it can be unit-tested exhaustively with no test harness.
 */

/** US fluid ounce. The only physical constant here; everything else is per-product. */
export const ML_PER_US_FLUID_OUNCE = 29.5735295625

/**
 * The subset of a product this module needs. Structural rather than the full
 * Row so tests can build a two-field object instead of a whole product.
 */
export interface ProductUnitFields {
  stock_unit: string
  pack_size: number | null
  bottle_size_ml: number | null
  pour_size_oz: number | null
}

/**
 * Compile-time proof that the real products row still satisfies the shape above.
 * If a migration renames or retypes one of these columns, this stops compiling
 * rather than letting the conversions silently read undefined.
 */
type ProductRow = Database['public']['Tables']['products']['Row']
type _AssertProductRowIsCompatible = ProductRow extends ProductUnitFields ? true : never
const _assertProductRowIsCompatible: _AssertProductRowIsCompatible = true
void _assertProductRowIsCompatible

/** A positive, finite number. Guards against nulls and bad data reaching the arithmetic. */
function isUsable(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * How many individual items are inside one unit of stock.
 *
 * "Bag of 8" is pack_size 8, so one bag counted is eight items on hand.
 * Packaged goods with no pack_size are 1:1 — a can is a can.
 *
 * A non-positive pack_size is treated as 1 rather than trusted. The database
 * constrains pack_size > 0, so this is unreachable through normal writes; it
 * returns a sane value instead of letting bad data multiply stock by zero.
 */
export function itemsPerStockUnit(product: ProductUnitFields): number {
  return isUsable(product.pack_size) ? product.pack_size : 1
}

/** Whether this product carries the fields needed for pour maths. */
export function isPourable(product: ProductUnitFields): boolean {
  return isUsable(product.bottle_size_ml) && isUsable(product.pour_size_oz)
}

/**
 * Pours in a single bottle, derived from that bottle's own size and pour size.
 * Null when the product is not liquor, or when either field is missing.
 *
 * Returned unrounded. A 750ml bottle at 1.5oz is 16.907… pours, and which way
 * that should be rounded depends on the question being asked — how many drinks
 * can be served (floor) is not the same as how much liquid is left (exact).
 * Callers round for their own purpose; this returns the true figure.
 */
export function poursPerBottle(product: ProductUnitFields): number | null {
  if (!isPourable(product)) return null
  const mlPerPour = product.pour_size_oz! * ML_PER_US_FLUID_OUNCE
  return product.bottle_size_ml! / mlPerPour
}

/**
 * Stock quantity to individual items.
 * 3 bags of 8 is 24 items; 3 cans with no pack size is 3 items.
 */
export function stockToItems(product: ProductUnitFields, stockQty: number): number {
  return stockQty * itemsPerStockUnit(product)
}

/** Individual items back to stock units. Fractional results are meaningful — half a case is real. */
export function itemsToStock(product: ProductUnitFields, itemQty: number): number {
  return itemQty / itemsPerStockUnit(product)
}

/**
 * Stock quantity to pours. Null when the product is not pourable.
 *
 * Composes through the pack size, so a case of 12 bottles converts correctly:
 * 1 case -> 12 bottles -> 12 x pours-per-bottle. A product stocked as bottles
 * has no pack size, so the middle step is a multiply by one.
 */
export function stockToPours(product: ProductUnitFields, stockQty: number): number | null {
  const perBottle = poursPerBottle(product)
  if (perBottle === null) return null
  return stockToItems(product, stockQty) * perBottle
}

/** Pours back to stock units. Null when the product is not pourable. */
export function poursToStock(product: ProductUnitFields, pours: number): number | null {
  const perBottle = poursPerBottle(product)
  if (perBottle === null) return null
  return itemsToStock(product, pours / perBottle)
}

/**
 * How a product's packaging reads in a list: "bag of 8", "bottle · 750ml".
 *
 * Presentational, but it lives here because it is the same product fields the
 * conversions above read, and a second place that interprets pack_size is a
 * second place to get it wrong.
 */
export function describeUnit(product: ProductUnitFields): string {
  const parts: string[] = [product.stock_unit]

  if (isUsable(product.pack_size)) parts[0] = `${product.stock_unit} of ${product.pack_size}`
  if (isUsable(product.bottle_size_ml)) parts.push(`${product.bottle_size_ml}ml`)
  if (isUsable(product.pour_size_oz)) parts.push(`${product.pour_size_oz}oz pour`)

  return parts.join(' · ')
}

/**
 * Whether a category is liquor, and so should collect bottle and pour sizes.
 *
 * Matched on the category's name because that is the only signal the data
 * carries — the pilot's sheet names them "Liquor- Big bottles" and "Liquor-
 * Shooters". A flag on the category would be sturdier, but adding one would be
 * schema work this slice does not call for.
 */
export function isLiquorCategoryName(name: string | null | undefined): boolean {
  if (!name) return false
  return /\b(liquor|spirit|whisk|vodka|gin|rum|tequila)/i.test(name)
}
