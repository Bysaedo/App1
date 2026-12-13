/**
 * Works out how to return Demo Kitchen to its starting state.
 *
 * Pure: it takes a snapshot of Demo Kitchen's rows and returns a plan. It reads
 * nothing and writes nothing, so every case below is unit-tested without a
 * database, and a dry run can print exactly what a real run would do.
 * scripts/demoSeed.ts carries the plan out, in the order of the fields of
 * DemoResetPlan.
 *
 * THE RULES IT WORKS WITHIN
 *   - The ledger is append-only. Nothing here updates or deletes an
 *     inventory_transactions row. Stock is put back by apply_count, which adds
 *     'counted' rows for the difference.
 *   - A product with ledger rows cannot be deleted (FK restrict, and the ledger
 *     outranks tidiness). A visitor's product like that is kept, detached and
 *     counted to zero.
 *   - Demo rows are recognised by their fixed ids (stableId), never by name, so
 *     a row a visitor renamed is found and renamed back.
 *
 * Everything it deletes is listed by id, taken from the snapshot. Nothing is
 * "delete everything that isn't a demo row", so a row the snapshot never saw
 * is left alone rather than swept up.
 */
import type { Database } from '../../types/database.types.ts'
import { DEMO_ORG_ID, DEMO_ORG_NAME } from '../../app/utils/demo.ts'
import { DEMO_DATA, type DemoData } from './demoData.ts'

type Tables = Database['public']['Tables']
type CategoryRow = Tables['categories']['Insert']
type SupplierRow = Tables['suppliers']['Insert']
type ProductRow = Tables['products']['Insert']
type OrderRow = Tables['purchase_orders']['Insert']
type OrderLineRow = Tables['purchase_order_lines']['Insert']
type LedgerRow = Tables['inventory_transactions']['Insert']

// ---------------------------------------------------------------------------
// The guard
// ---------------------------------------------------------------------------

/**
 * Proves the organization about to be reset is Demo Kitchen, and returns the
 * guest's user id: the organization's only member, or null before the first run
 * has added one.
 *
 * The reset runs with the secret key, which bypasses RLS. This is the check that
 * stands between a typo and the venue's data, so it demands the fixed id AND the
 * name, and refuses an organization with anyone in it besides the guest. Adding
 * a real person to Demo Kitchen would put the guest's banner and the visitors'
 * edits in front of them, and the reset would start treating their work as
 * visitor mess.
 */
export function assertDemoOrganization(
  organization: { id: string; name: string } | null,
  memberUserIds: string[],
  knownGuestUserId?: string | null
): string | null {
  if (!organization) {
    throw new Error(
      `There is no organization with the Demo Kitchen id (${DEMO_ORG_ID}). Run with --create to make it.`
    )
  }
  if (organization.id !== DEMO_ORG_ID) {
    throw new Error(
      `Refusing to reset organization ${organization.id}: the demo reset only ever touches ${DEMO_ORG_ID}.`
    )
  }
  if (organization.name !== DEMO_ORG_NAME) {
    throw new Error(
      `Refusing to reset: organization ${organization.id} is named "${organization.name}", not "${DEMO_ORG_NAME}".`
    )
  }

  const members = [...new Set(memberUserIds)]
  if (members.length > 1) {
    throw new Error(
      `Refusing to reset: ${DEMO_ORG_NAME} has ${members.length} members. It must have only the guest.`
    )
  }

  const member = members[0] ?? null
  if (member && knownGuestUserId && member !== knownGuestUserId) {
    throw new Error(
      `Refusing to reset: ${DEMO_ORG_NAME}'s member (${member}) is not the guest user (${knownGuestUserId}).`
    )
  }
  return member
}

/**
 * The guest's login is public, so the guest must belong to Demo Kitchen and
 * nothing else. A membership anywhere else would hand that organization's data
 * to anyone who clicks "Continue as guest". The reset refuses rather than
 * removing it: memberships of other organizations are not its to change.
 */
export function assertGuestOnlyInDemo(guestOrganizationIds: string[]): void {
  const others = guestOrganizationIds.filter((id) => id !== DEMO_ORG_ID)
  if (others.length) {
    throw new Error(
      `Refusing to reset: the guest user is also a member of ${others.join(', ')}. ` +
        `The guest's login is public, so it must belong to ${DEMO_ORG_NAME} only. Remove that membership by hand.`
    )
  }
}

// ---------------------------------------------------------------------------
// Exact decimal arithmetic
//
// Stock is `numeric` in Postgres. Summing it as JavaScript floats would decide
// that 0.1 + 0.2 does not equal 0.3 and "correct" stock that was never wrong.
// Values are turned into scaled BigInts and compared exactly instead.
// ---------------------------------------------------------------------------

interface Decimal {
  units: bigint
  scale: number
}

function toDecimal(value: number | string): Decimal {
  const text = String(value).trim().toLowerCase()
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/.exec(text)
  if (!match || (!match[2] && !match[3])) throw new Error(`Not a number: "${value}"`)

  const [, sign, whole = '', fraction = '', exponent = '0'] = match
  let digits = whole + fraction
  let scale = fraction.length - Number(exponent)
  if (scale < 0) {
    digits += '0'.repeat(-scale)
    scale = 0
  }
  const units = BigInt(digits || '0')
  return { units: sign === '-' ? -units : units, scale }
}

function rescale(d: Decimal, scale: number): bigint {
  return d.units * 10n ** BigInt(scale - d.scale)
}

function addDecimal(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale)
  return { units: rescale(a, scale) + rescale(b, scale), scale }
}

function equalDecimal(a: Decimal, b: Decimal): boolean {
  const scale = Math.max(a.scale, b.scale)
  return rescale(a, scale) === rescale(b, scale)
}

function formatDecimal(d: Decimal): string {
  const negative = d.units < 0n
  const digits = (negative ? -d.units : d.units).toString().padStart(d.scale + 1, '0')
  const whole = digits.slice(0, digits.length - d.scale)
  const fraction = d.scale ? digits.slice(digits.length - d.scale).replace(/0+$/, '') : ''
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

/** What the reset reads about Demo Kitchen before deciding anything. */
export interface DemoSnapshot {
  categories: Array<{ id: string }>
  suppliers: Array<{ id: string }>
  products: Array<{ id: string; name: string }>
  orders: Array<{ id: string }>
  orderLines: Array<{ id: string; purchase_order_id: string; product_id: string }>
  ledger: Array<{ product_id: string; quantity: number | string; source: string | null }>
  /** Products with at least one row in `counts`. */
  countedProductIds: string[]
}

export const EMPTY_SNAPSHOT: DemoSnapshot = {
  categories: [],
  suppliers: [],
  products: [],
  orders: [],
  orderLines: [],
  ledger: [],
  countedProductIds: []
}

export interface StockChange {
  productId: string
  /** Ledger total once the plan's history rows are written. */
  recorded: string
  target: number
}

/**
 * The reset, step by step. The executor runs the fields in this order; each
 * step relies on the ones before it.
 */
export interface DemoResetPlan {
  // Categories and suppliers: put the demo ones back (top categories first).
  upsertCategories: CategoryRow[]
  upsertSuppliers: SupplierRow[]

  // Products: put the demo ones back. Never touches current_stock.
  upsertProducts: ProductRow[]

  // Orders, all settled before visitor products are judged.
  /** Orders a visitor made. Their lines go with them (cascade). */
  deleteOrders: string[]
  /**
   * Lines on demo orders that a visitor added, plus demo lines a visitor moved
   * to another product or order. Deleted BEFORE the demo lines are upserted:
   * lines are unique per (order, product), and putting a moved line back while
   * the line that took its place still exists would collide.
   */
  deleteOrderLines: string[]
  upsertOrders: OrderRow[]
  upsertOrderLines: OrderLineRow[]

  // Products a visitor added.
  /** Count observations of the products about to be deleted. */
  deleteCountsForProducts: string[]
  /** Visitor products with no ledger rows and no remaining order lines. */
  deleteProducts: string[]
  /**
   * Visitor products with ledger rows. They cannot be deleted, so supplier,
   * category and pars are cleared (they drop out of suggested orders) and
   * stock is counted to zero below.
   */
  detachProducts: string[]

  // Suppliers and categories a visitor added. Nothing points at them now.
  /** Their parent_id is cleared first, so nesting never decides delete order. */
  deleteCategories: string[]
  deleteSuppliers: string[]

  /** Backdated deliveries for demo orders whose history is not in the ledger yet. */
  writeHistory: LedgerRow[]

  /** Only products whose ledger total differs from the target. Sent to apply_count. */
  stockChanges: StockChange[]
}

const historySource = (orderId: string) => `purchase_order:${orderId}`

function daysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

export function planDemoReset(
  current: DemoSnapshot,
  options: { now: Date; data?: DemoData }
): DemoResetPlan {
  const data = options.data ?? DEMO_DATA
  const { now } = options
  const org = DEMO_ORG_ID

  const demoCategoryIds = new Set(data.categories.map((c) => c.id))
  const demoSupplierIds = new Set(data.suppliers.map((s) => s.id))
  const demoProductIds = new Set(data.products.map((p) => p.id))
  const demoOrderIds = new Set(data.orders.map((o) => o.id))
  const demoLines = new Map(
    data.orders.flatMap((o) => o.lines.map((l) => [l.id, { ...l, orderId: o.id }] as const))
  )

  // --- categories, suppliers, products --------------------------------------
  const upsertCategories: CategoryRow[] = [
    ...data.categories.filter((c) => c.parentId === null),
    ...data.categories.filter((c) => c.parentId !== null)
  ].map((c) => ({
    id: c.id,
    organization_id: org,
    name: c.name,
    parent_id: c.parentId,
    sort_order: c.sortOrder
  }))

  const upsertSuppliers: SupplierRow[] = data.suppliers.map((s) => ({
    id: s.id,
    organization_id: org,
    name: s.name,
    contact: s.contact,
    order_method: s.orderMethod,
    order_note: s.orderNote
  }))

  const upsertProducts: ProductRow[] = data.products.map((p) => ({
    id: p.id,
    organization_id: org,
    name: p.name,
    category_id: p.categoryId,
    supplier_id: p.supplierId,
    stock_unit: p.stockUnit,
    pack_size: p.packSize,
    bottle_size_ml: p.bottleSizeMl,
    pour_size_oz: p.pourSizeOz,
    par_min: p.parMin,
    par_max: p.parMax
  }))

  // --- orders -----------------------------------------------------------------
  const deleteOrders = current.orders.filter((o) => !demoOrderIds.has(o.id)).map((o) => o.id)
  const deletedOrders = new Set(deleteOrders)

  const deleteOrderLines = current.orderLines
    .filter((line) => {
      if (deletedOrders.has(line.purchase_order_id)) return false // cascades with its order
      if (!demoOrderIds.has(line.purchase_order_id)) return false // an order the snapshot never saw
      const demo = demoLines.get(line.id)
      if (!demo) return true // a visitor added it to a demo order
      return demo.orderId !== line.purchase_order_id || demo.productId !== line.product_id
    })
    .map((line) => line.id)
  const deletedLines = new Set(deleteOrderLines)

  const upsertOrders: OrderRow[] = data.orders.map((o) => ({
    id: o.id,
    organization_id: org,
    supplier_id: o.supplierId,
    status: o.status,
    created_at: daysAgo(now, o.placedDaysAgo)
  }))

  const upsertOrderLines: OrderLineRow[] = data.orders.flatMap((o) =>
    o.lines.map((l) => ({
      id: l.id,
      organization_id: org,
      purchase_order_id: o.id,
      product_id: l.productId,
      suggested_qty: l.suggestedQty,
      ordered_qty: l.orderedQty,
      received_qty: l.receivedQty
    }))
  )

  // --- visitor products ---------------------------------------------------------
  const productsWithLedger = new Set(current.ledger.map((t) => t.product_id))
  const counted = new Set(current.countedProductIds)

  // Lines still standing once the order steps have run: demo lines (which now
  // point at demo products) and lines on orders the snapshot did not include.
  const remainingLines = current.orderLines.filter(
    (line) =>
      !deletedOrders.has(line.purchase_order_id) &&
      !deletedLines.has(line.id) &&
      !demoLines.has(line.id)
  )

  const visitorProducts = current.products.filter((p) => !demoProductIds.has(p.id))
  const deleteProducts: string[] = []
  const detachProducts: string[] = []

  for (const product of visitorProducts) {
    if (productsWithLedger.has(product.id)) {
      detachProducts.push(product.id)
      continue
    }

    const stillOrdered = remainingLines.filter((l) => l.product_id === product.id)
    if (stillOrdered.length) {
      // The order steps remove every line a visitor could have made, so this
      // means something the reset cannot account for, such as an order created
      // while it was reading. Stop rather than guess; a second run will see it.
      throw new Error(
        `Visitor product "${product.name}" (${product.id}) is still on order line(s) ` +
          `${stillOrdered.map((l) => l.id).join(', ')} that the reset cannot account for. ` +
          'Nothing was planned. Run the reset again; if this persists, look at those lines by hand.'
      )
    }

    deleteProducts.push(product.id)
  }

  const deleteCountsForProducts = deleteProducts.filter((id) => counted.has(id))

  // --- visitor suppliers and categories ------------------------------------------
  const deleteCategories = current.categories
    .filter((c) => !demoCategoryIds.has(c.id))
    .map((c) => c.id)
  const deleteSuppliers = current.suppliers
    .filter((s) => !demoSupplierIds.has(s.id))
    .map((s) => s.id)

  // --- delivery history ------------------------------------------------------------
  // Written once per demo order. Keyed on the ledger's source, which is what
  // confirm_delivery writes too, so a recreated order never gets its delivery
  // counted twice.
  const sources = new Set(current.ledger.map((t) => t.source))
  const writeHistory: LedgerRow[] = data.orders
    .filter((o) => o.status === 'received' && o.receivedDaysAgo !== null)
    .filter((o) => !sources.has(historySource(o.id)))
    .flatMap((o) =>
      o.lines
        .filter((l) => l.receivedQty !== null && l.receivedQty > 0)
        .map((l) => ({
          organization_id: org,
          product_id: l.productId,
          type: 'received',
          quantity: l.receivedQty!,
          occurred_at: daysAgo(now, o.receivedDaysAgo!),
          source: historySource(o.id)
        }))
    )

  // --- stock -------------------------------------------------------------------------
  const totals = new Map<string, Decimal>()
  for (const row of [...current.ledger, ...writeHistory]) {
    const previous = totals.get(row.product_id) ?? { units: 0n, scale: 0 }
    totals.set(row.product_id, addDecimal(previous, toDecimal(row.quantity)))
  }

  const targets: Array<{ productId: string; target: number }> = [
    ...data.products.map((p) => ({ productId: p.id, target: p.targetStock })),
    ...detachProducts.map((productId) => ({ productId, target: 0 }))
  ]

  const stockChanges: StockChange[] = targets
    .map(({ productId, target }) => {
      const recorded = totals.get(productId) ?? { units: 0n, scale: 0 }
      return { productId, recorded, target }
    })
    .filter(({ recorded, target }) => !equalDecimal(recorded, toDecimal(target)))
    .map(({ productId, recorded, target }) => ({
      productId,
      recorded: formatDecimal(recorded),
      target
    }))
    // apply_count locks products in id order; sending them that way keeps
    // the payload and the dry-run report stable from run to run.
    .sort((a, b) => a.productId.localeCompare(b.productId))

  return {
    upsertCategories,
    upsertSuppliers,
    upsertProducts,
    deleteOrders,
    deleteOrderLines,
    upsertOrders,
    upsertOrderLines,
    deleteCountsForProducts,
    deleteProducts,
    detachProducts,
    deleteCategories,
    deleteSuppliers,
    writeHistory,
    stockChanges
  }
}

/** Exposed for tests: the decimal handling decides whether stock is "wrong". */
export const _decimal = { toDecimal, addDecimal, equalDecimal, formatDecimal }
