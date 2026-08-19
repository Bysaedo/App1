/**
 * Supplier vocabulary and the small amount of logic behind it.
 *
 * CLAUDE.md's first tenet is that suppliers are vendor-agnostic — names the
 * user types in, with no catalogue, no approved list and no integration behind
 * them. That is the product's defining advantage over the competition, and most
 * of honouring it is a matter of not building things: no lookup, no validation
 * against a directory, no "we don't support that distributor".
 *
 * What is left is this: three ways an order actually gets placed at a small
 * venue, and a free-text line for the part that never fits a field.
 *
 * Free of Nuxt and Supabase imports so it can be unit-tested directly.
 */

export type OrderMethod = 'phone' | 'email' | 'rep'

/** Mirrors the CHECK constraint on suppliers.order_method. */
export const ORDER_METHODS: ReadonlyArray<{ value: OrderMethod; label: string; hint: string }> = [
  { value: 'phone', label: 'Phone call', hint: 'You ring them with the order.' },
  { value: 'email', label: 'Email', hint: 'You send the order over.' },
  { value: 'rep', label: 'Rep visit', hint: 'Someone stops by and takes it.' }
] as const

const LABELS: Record<OrderMethod, string> = {
  phone: 'Phone call',
  email: 'Email',
  rep: 'Rep visit'
}

export function isOrderMethod(value: string | null | undefined): value is OrderMethod {
  return value === 'phone' || value === 'email' || value === 'rep'
}

/**
 * How ordering works with this supplier, as one readable line.
 *
 * The note stands on its own when no method is set. Someone who has written
 * "ring before 10am" has told us more than the method dropdown would have, and
 * hiding it because a separate field is blank would be throwing away the more
 * useful half.
 *
 * Returns null when there is genuinely nothing recorded, so the caller can say
 * so in its own words rather than being handed the string "Not recorded".
 */
export function describeOrderMethod(
  method: string | null | undefined,
  note: string | null | undefined
): string | null {
  const label = isOrderMethod(method) ? LABELS[method] : null
  const trimmedNote = note?.trim() || null

  if (label && trimmedNote) return `${label} · ${trimmedNote}`
  return label ?? trimmedNote
}

/** What a supplier form holds. Every field but the name is optional. */
export interface SupplierFormValues {
  name: string
  contact: string
  order_method: OrderMethod | null
  order_note: string
}

export const EMPTY_SUPPLIER_FORM: SupplierFormValues = {
  name: '',
  contact: '',
  order_method: null,
  order_note: ''
}

/**
 * The only rule: a supplier needs a name.
 *
 * Everything else is optional because the alternative is friction, and friction
 * here is the competitor's problem, not ours. Someone who knows only that they
 * buy limes from "the guy at the market" should be able to write that down and
 * carry on; the contact details can arrive later, or never.
 *
 * Existing names are passed in only to catch a duplicate — which is a warning
 * the caller may act on, not a prohibition. Two suppliers really can be called
 * "Coca-Cola" at a venue that deals with two depots.
 */
export function validateSupplier(values: SupplierFormValues): string | null {
  if (!values.name.trim()) return 'Give the supplier a name.'
  return null
}

export function isDuplicateName(name: string, existingNames: readonly string[]): boolean {
  const candidate = name.trim().toLowerCase()
  if (!candidate) return false
  return existingNames.some((existing) => existing.trim().toLowerCase() === candidate)
}

/** Trims the form into what the database should store — blank means "not recorded". */
export function toSupplierPayload(values: SupplierFormValues): {
  name: string
  contact: string | null
  order_method: OrderMethod | null
  order_note: string | null
} {
  return {
    name: values.name.trim(),
    contact: values.contact.trim() || null,
    order_method: values.order_method,
    order_note: values.order_note.trim() || null
  }
}

/** Just enough of a product to count it against a supplier. */
export interface SupplierCountableProduct {
  supplier_id: string | null
}

export interface SupplierProductTally {
  /** supplier id → how many products name it. */
  bySupplier: Map<string, number>
  /**
   * Products with no supplier at all.
   *
   * These are the ones that can never appear in a suggested order, however low
   * they run — generate_suggested_order groups by supplier, and a product with
   * none has no group to sit in. It is the single gap that stops the ordering
   * loop working end to end, which is why it gets counted separately rather
   * than being left as an absence.
   */
  unassigned: number
}

export function tallySupplierProducts(
  products: readonly SupplierCountableProduct[]
): SupplierProductTally {
  const bySupplier = new Map<string, number>()
  let unassigned = 0

  for (const product of products) {
    if (!product.supplier_id) {
      unassigned += 1
      continue
    }
    bySupplier.set(product.supplier_id, (bySupplier.get(product.supplier_id) ?? 0) + 1)
  }

  return { bySupplier, unassigned }
}
