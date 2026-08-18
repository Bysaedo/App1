/**
 * Recent activity, phrased the way she would say it.
 *
 * The ledger is a stock audit trail, not a diary: receiving one delivery of
 * twelve products writes twelve rows, and a count writes one row per product
 * that had drifted. Rendered literally that would be a log — the exact thing
 * CLAUDE.md's fifth tenet says to cut — and it would bury the two or three
 * things that actually happened this week under a hundred that are really one
 * event seen from the database's side.
 *
 * So events are grouped the way the work happened. A delivery is one event
 * because one van turned up. A day's counting is one event because it was one
 * walk round the shelves. Adjustments and usage stay individual, because each
 * one was a separate decision someone made.
 *
 * Free of Nuxt and Supabase imports so it can be unit-tested directly.
 */

export type ActivityKind = 'received' | 'placed' | 'counted' | 'adjusted' | 'used'

export interface ActivityEvent {
  id: string
  kind: ActivityKind
  /** ISO timestamp — orders the feed and drives the relative phrase. */
  at: string
  title: string
  /** The supporting figure: "+16 units", "12 products". Empty when there isn't one. */
  detail: string
}

/** The ledger row fields this reads. Deliberately narrower than the table. */
export interface ActivityTransaction {
  id: string
  product_id: string
  type: string
  quantity: number | string
  occurred_at: string
  source: string | null
  product: { name: string } | null
}

/** The order fields this reads. */
export interface ActivityOrder {
  id: string
  status: string
  created_at: string
  supplier: { name: string } | null
  lines: readonly unknown[]
}

/** A handful, not a log. */
export const DEFAULT_ACTIVITY_LIMIT = 6

/** confirm_delivery stamps every ledger row it writes with the order it came from. */
const ORDER_SOURCE = /^purchase_order:(.+)$/

/**
 * Postgres numerics can arrive as strings depending on the driver and the shape
 * of the query, and a quantity silently becoming NaN would show as "+NaN units"
 * rather than failing anywhere visible.
 */
function toNumber(value: number | string): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Up to two decimals, trailing zeros dropped: 1.5 not 1.50, 12 not 12.00. */
function formatQuantity(value: number): string {
  return String(Math.round(value * 100) / 100)
}

function quantified(value: number, singular: string): string {
  return `${formatQuantity(value)} ${value === 1 ? singular : `${singular}s`}`
}

/**
 * "+16 units" / "-3 units".
 *
 * The sign is the point. Which way stock moved is the whole content of a ledger
 * row, and an unsigned "3 units" next to the word "adjusted" says nothing.
 */
function signedUnits(value: number): string {
  return `${value < 0 ? '-' : '+'}${quantified(Math.abs(value), 'unit')}`
}

function localDayKey(iso: string): string {
  const date = new Date(iso)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function newer(a: string, b: string): string {
  return Date.parse(a) > Date.parse(b) ? a : b
}

/**
 * Builds the feed from the ledger and the orders.
 *
 * Orders are here because placing one is something she did and wants to
 * remember, and it writes nothing to the ledger — deliberately, since stock
 * only moves when a delivery actually arrives. Reading the ledger alone would
 * show the delivery and not the order that caused it.
 */
export function buildActivity(
  transactions: readonly ActivityTransaction[],
  orders: readonly ActivityOrder[],
  options: { limit?: number } = {}
): ActivityEvent[] {
  const events: ActivityEvent[] = []
  const supplierByOrder = new Map<string, string | null>()
  for (const order of orders) supplierByOrder.set(order.id, order.supplier?.name ?? null)

  // --- deliveries: one event per order, however many lines it had ------------
  const deliveries = new Map<string, { at: string; total: number }>()

  for (const transaction of transactions) {
    if (transaction.type !== 'received') continue

    const orderId = transaction.source?.match(ORDER_SOURCE)?.[1]
    if (!orderId) {
      // Received stock with no order behind it — not something the app writes
      // today, but the ledger allows it and dropping rows would be worse.
      events.push({
        id: `received:${transaction.id}`,
        kind: 'received',
        at: transaction.occurred_at,
        title: `${transaction.product?.name ?? 'Stock'} received`,
        detail: signedUnits(toNumber(transaction.quantity))
      })
      continue
    }

    const group = deliveries.get(orderId) ?? { at: transaction.occurred_at, total: 0 }
    group.total += toNumber(transaction.quantity)
    group.at = newer(group.at, transaction.occurred_at)
    deliveries.set(orderId, group)
  }

  for (const [orderId, group] of deliveries) {
    const supplier = supplierByOrder.get(orderId)
    events.push({
      id: `delivery:${orderId}`,
      kind: 'received',
      at: group.at,
      title: supplier ? `${supplier} delivery received` : 'Delivery received',
      detail: signedUnits(group.total)
    })
  }

  // --- counting: one event per day's walk ------------------------------------
  //
  // Grouped by day rather than by apply_count call, because the inline editor
  // sends a shelf walk in batches of twenty-five — one afternoon's counting is
  // a dozen calls and one thing that happened.
  const countDays = new Map<
    string,
    { at: string; delta: number; products: Set<string>; name: string | null }
  >()

  for (const transaction of transactions) {
    if (transaction.type !== 'counted') continue

    const key = localDayKey(transaction.occurred_at)
    const day = countDays.get(key) ?? {
      at: transaction.occurred_at,
      delta: 0,
      products: new Set<string>(),
      name: transaction.product?.name ?? null
    }
    day.delta += toNumber(transaction.quantity)
    day.products.add(transaction.product_id)
    day.at = newer(day.at, transaction.occurred_at)
    countDays.set(key, day)
  }

  for (const [key, day] of countDays) {
    // One product is a correction she typed on a single row; several is a
    // count. Naming the product in the first case is the useful thing, and
    // saying "1 product" instead would be strictly less informative.
    const single = day.products.size === 1
    events.push({
      id: `count:${key}`,
      kind: 'counted',
      at: day.at,
      title: single && day.name ? `${day.name} counted` : 'Stock counted',
      detail: single ? signedUnits(day.delta) : quantified(day.products.size, 'product')
    })
  }

  // --- adjustments and usage: each one a separate decision -------------------
  for (const transaction of transactions) {
    if (transaction.type !== 'adjusted' && transaction.type !== 'used') continue
    const verb = transaction.type === 'used' ? 'used' : 'adjusted'
    events.push({
      id: `${verb}:${transaction.id}`,
      kind: transaction.type === 'used' ? 'used' : 'adjusted',
      at: transaction.occurred_at,
      title: `${transaction.product?.name ?? 'Stock'} ${verb}`,
      detail: signedUnits(toNumber(transaction.quantity))
    })
  }

  // --- orders placed ---------------------------------------------------------
  //
  // A received order was placed too, and both are worth remembering: the order
  // going out and the van arriving are separate days and separate events. A
  // suggestion is neither — nothing has happened until she places it.
  for (const order of orders) {
    if (order.status !== 'placed' && order.status !== 'received') continue
    events.push({
      id: `placed:${order.id}`,
      kind: 'placed',
      at: order.created_at,
      title: order.supplier?.name ? `Order placed with ${order.supplier.name}` : 'Order placed',
      detail: quantified(order.lines.length, 'product')
    })
  }

  // Ties broken by id so the order is stable between renders rather than
  // depending on how the events happened to be built.
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id))

  return events.slice(0, options.limit ?? DEFAULT_ACTIVITY_LIMIT)
}

/**
 * When something happened, in words rather than a timestamp.
 *
 * "yesterday" is what she would say, and it is what makes this a memory rather
 * than a log. Exact times are for auditing, which is a different feature on a
 * different screen.
 *
 * Everything is computed in the local calendar, not in elapsed hours: something
 * at 11pm last night is "yesterday" at 8am even though it is nine hours ago.
 *
 * `now` is injectable so the behaviour is testable without freezing the clock.
 */
export function describeWhen(at: string, now: Date = new Date()): string {
  const then = new Date(at)
  if (Number.isNaN(then.getTime())) return ''

  const elapsed = now.getTime() - then.getTime()
  // A minute of tolerance for the clock skew between the browser and the
  // database, so a delivery just confirmed does not read as being in the future.
  if (elapsed < 2 * 60_000 && elapsed > -60_000) return 'just now'

  const days = calendarDaysBetween(then, now)
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  // Within the week a weekday name locates it better than "5 days ago" does;
  // past that it stops being a day she remembers and a date is clearer.
  if (days > 1 && days < 7) return then.toLocaleDateString(undefined, { weekday: 'long' })
  return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function calendarDaysBetween(then: Date, now: Date): number {
  // Rounded because a DST change makes one of these days 23 or 25 hours long.
  return Math.round((startOfLocalDay(now) - startOfLocalDay(then)) / 86_400_000)
}
