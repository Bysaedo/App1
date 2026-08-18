import { describe, it, expect } from 'vitest'
import {
  buildActivity,
  describeWhen,
  type ActivityOrder,
  type ActivityTransaction
} from '../../app/utils/activity'

/**
 * The activity feed exists to be a memory, so the thing worth testing is not
 * that rows come back — it is that a delivery of twelve products reads as one
 * delivery, and that the sentence says what actually happened.
 */

const ORDER_ID = 'ord-1'

function tx(overrides: Partial<ActivityTransaction> = {}): ActivityTransaction {
  return {
    id: Math.random().toString(36).slice(2),
    product_id: 'p1',
    type: 'received',
    quantity: 1,
    occurred_at: '2026-08-17T10:00:00.000Z',
    source: null,
    product: { name: 'Limes' },
    ...overrides
  }
}

function order(overrides: Partial<ActivityOrder> = {}): ActivityOrder {
  return {
    id: ORDER_ID,
    status: 'received',
    created_at: '2026-08-16T09:00:00.000Z',
    supplier: { name: 'Greco' },
    lines: [{}, {}, {}],
    ...overrides
  }
}

describe('grouping the ledger into things that happened', () => {
  it('reads a delivery as one event, not one per line', () => {
    const lines = [4, 6, 6].map((quantity, index) =>
      tx({
        id: `t${index}`,
        product_id: `p${index}`,
        quantity,
        source: `purchase_order:${ORDER_ID}`
      })
    )

    const events = buildActivity(lines, [order()])
    const received = events.filter((event) => event.kind === 'received')

    expect(received).toHaveLength(1)
    expect(received[0]!.title).toBe('Greco delivery received')
    expect(received[0]!.detail).toBe('+16 units')
  })

  it('keeps two deliveries from the same supplier apart', () => {
    const events = buildActivity(
      [
        tx({ id: 'a', quantity: 5, source: 'purchase_order:ord-1' }),
        tx({ id: 'b', quantity: 7, source: 'purchase_order:ord-2' })
      ],
      [order({ id: 'ord-1' }), order({ id: 'ord-2' })]
    )

    expect(events.filter((event) => event.kind === 'received')).toHaveLength(2)
  })

  it("names the delivery even when the order's supplier is unknown", () => {
    const events = buildActivity([tx({ quantity: 3, source: 'purchase_order:ord-9' })], [])
    expect(events[0]!.title).toBe('Delivery received')
  })

  it('collapses a day of counting into one entry', () => {
    // A shelf walk is sent in batches of twenty-five, so one afternoon is a
    // dozen apply_count calls and one thing that happened.
    // Local-time strings, no Z: the grouping is by local calendar day, so a UTC
    // instant would land on either side of midnight depending on the machine.
    const counts = ['09:10', '09:40', '11:05'].map((time, index) =>
      tx({
        id: `c${index}`,
        product_id: `p${index}`,
        type: 'counted',
        quantity: -1,
        occurred_at: `2026-08-17T${time}:00`,
        source: 'count'
      })
    )

    const events = buildActivity(counts, [])
    const counted = events.filter((event) => event.kind === 'counted')

    expect(counted).toHaveLength(1)
    expect(counted[0]!.title).toBe('Stock counted')
    expect(counted[0]!.detail).toBe('3 products')
  })

  it('names the product when a count touched only one', () => {
    // The single-row case is a correction typed on one line, and "1 product"
    // would say strictly less than the product's name does.
    const events = buildActivity(
      [tx({ type: 'counted', quantity: -2, source: 'count', product: { name: 'Limes' } })],
      []
    )

    expect(events[0]!.title).toBe('Limes counted')
    expect(events[0]!.detail).toBe('-2 units')
  })

  it('counts a product once even when two batches touched it', () => {
    const events = buildActivity(
      [
        tx({
          id: 'x',
          product_id: 'p1',
          type: 'counted',
          quantity: -1,
          occurred_at: '2026-08-17T09:00:00'
        }),
        tx({
          id: 'y',
          product_id: 'p1',
          type: 'counted',
          quantity: -1,
          occurred_at: '2026-08-17T14:00:00'
        }),
        tx({
          id: 'z',
          product_id: 'p2',
          type: 'counted',
          quantity: 3,
          occurred_at: '2026-08-17T14:00:00'
        })
      ],
      []
    )

    expect(events[0]!.detail).toBe('2 products')
  })

  it('leaves adjustments and usage as separate decisions', () => {
    const events = buildActivity(
      [
        tx({ id: 'a', type: 'adjusted', quantity: 3, product: { name: 'Limes' } }),
        tx({ id: 'b', type: 'used', quantity: -2, product: { name: 'Ice' } })
      ],
      []
    )

    expect(events.map((event) => `${event.title} · ${event.detail}`)).toEqual([
      'Limes adjusted · +3 units',
      'Ice used · -2 units'
    ])
  })
})

describe('orders, which the ledger cannot see', () => {
  it('shows an order being placed, though it moves no stock', () => {
    // Placing writes nothing to inventory_transactions on purpose — stock only
    // moves when the van arrives. Reading the ledger alone would show the
    // delivery and never the order that caused it.
    const events = buildActivity([], [order({ status: 'placed' })])

    expect(events).toHaveLength(1)
    expect(events[0]!.title).toBe('Order placed with Greco')
    expect(events[0]!.detail).toBe('3 products')
  })

  it('shows both the placing and the delivery for one order', () => {
    const events = buildActivity(
      [tx({ quantity: 16, source: `purchase_order:${ORDER_ID}` })],
      [order({ status: 'received' })]
    )

    expect(events.map((event) => event.kind)).toEqual(['received', 'placed'])
  })

  it('ignores a suggestion, because nothing has happened yet', () => {
    expect(buildActivity([], [order({ status: 'suggested' })])).toEqual([])
  })
})

describe('keeping it short', () => {
  it('returns newest first and stops at a handful', () => {
    const orders = Array.from({ length: 12 }, (_, index) =>
      order({
        id: `ord-${index}`,
        status: 'placed',
        created_at: `2026-08-${String(index + 1).padStart(2, '0')}T09:00:00.000Z`
      })
    )

    const events = buildActivity([], orders)

    expect(events).toHaveLength(6)
    expect(events[0]!.id).toBe('placed:ord-11')
    const times = events.map((event) => Date.parse(event.at))
    expect([...times].sort((a, b) => b - a)).toEqual(times)
  })

  it('honours an explicit limit', () => {
    const orders = Array.from({ length: 5 }, (_, index) =>
      order({ id: `ord-${index}`, status: 'placed' })
    )
    expect(buildActivity([], orders, { limit: 2 })).toHaveLength(2)
  })
})

describe('quantities', () => {
  it('survives a numeric arriving as a string', () => {
    // Postgres numerics do not always come back as JS numbers, and "+NaN units"
    // would fail nowhere visible.
    const events = buildActivity([tx({ type: 'adjusted', quantity: '2.50' })], [])
    expect(events[0]!.detail).toBe('+2.5 units')
  })

  it('says "unit" for one of them', () => {
    const events = buildActivity([tx({ type: 'adjusted', quantity: 1 })], [])
    expect(events[0]!.detail).toBe('+1 unit')
  })
})

describe('describeWhen', () => {
  const now = new Date('2026-08-17T15:00:00')

  it('says just now for something a moment old', () => {
    expect(describeWhen(new Date(now.getTime() - 30_000).toISOString(), now)).toBe('just now')
  })

  it('says today and yesterday by the calendar, not by elapsed hours', () => {
    // 11pm last night is "yesterday" at 8am, though it is only nine hours ago.
    expect(describeWhen('2026-08-17T08:00:00', now)).toBe('today')
    expect(describeWhen('2026-08-16T23:00:00', now)).toBe('yesterday')
  })

  it('names the weekday inside the last week', () => {
    const at = '2026-08-13T10:00:00'
    expect(describeWhen(at, now)).toBe(
      new Date(at).toLocaleDateString(undefined, { weekday: 'long' })
    )
  })

  it('falls back to a date once it stops being a day she remembers', () => {
    const at = '2026-07-02T10:00:00'
    expect(describeWhen(at, now)).toBe(
      new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    )
  })
})
