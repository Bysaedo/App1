import { describe, it, expect } from 'vitest'
import {
  planDemoReset,
  assertDemoOrganization,
  assertGuestOnlyInDemo,
  EMPTY_SNAPSHOT,
  _decimal,
  type DemoSnapshot
} from '../../scripts/lib/demoReset.ts'
import { DEMO_DATA } from '../../scripts/lib/demoData.ts'
import { stableId } from '../../scripts/lib/stableId.ts'
import { DEMO_ORG_ID, DEMO_ORG_NAME } from '../../app/utils/demo'

/**
 * The reset planner.
 *
 * Each test starts from the state a clean run leaves behind, then does what a
 * visitor might, and checks the plan puts it back without ever needing to edit
 * or delete a ledger row.
 */

const NOW = new Date('2026-12-11T12:00:00.000Z')
const plan = (snapshot: DemoSnapshot) => planDemoReset(snapshot, { now: NOW })

const { products, orders } = DEMO_DATA
const product = (key: string) => products.find((p) => p.key === key)!
const order = (key: string) => orders.find((o) => o.key === key)!

const placed = order('copper-kettle-open')
const received = order('riverbend-3-weeks')

const visitorId = (label: string) => stableId(`test-visitor:${label}`)

/**
 * Demo Kitchen as a clean run leaves it: every demo row, the delivery history
 * in the ledger, and a 'counted' row bringing each product to its target.
 */
function cleanSnapshot(): DemoSnapshot {
  const ledger: DemoSnapshot['ledger'] = []
  const history = new Map<string, number>()

  for (const o of orders.filter((x) => x.status === 'received')) {
    for (const l of o.lines.filter((x) => x.receivedQty! > 0)) {
      ledger.push({
        product_id: l.productId,
        quantity: l.receivedQty!,
        source: `purchase_order:${o.id}`
      })
      history.set(l.productId, (history.get(l.productId) ?? 0) + l.receivedQty!)
    }
  }
  for (const p of products) {
    const delta = p.targetStock - (history.get(p.id) ?? 0)
    if (delta !== 0) ledger.push({ product_id: p.id, quantity: delta, source: 'count' })
  }

  return {
    categories: DEMO_DATA.categories.map((c) => ({ id: c.id })),
    suppliers: DEMO_DATA.suppliers.map((s) => ({ id: s.id })),
    products: products.map((p) => ({ id: p.id, name: p.name })),
    orders: orders.map((o) => ({ id: o.id })),
    orderLines: orders.flatMap((o) =>
      o.lines.map((l) => ({ id: l.id, purchase_order_id: o.id, product_id: l.productId }))
    ),
    ledger,
    countedProductIds: ledger.filter((t) => t.source === 'count').map((t) => t.product_id)
  }
}

function withVisitorProduct(snapshot: DemoSnapshot, label: string): string {
  const id = visitorId(label)
  snapshot.products.push({ id, name: `Visitor ${label}` })
  return id
}

describe('planDemoReset: nothing to undo', () => {
  it('deletes nothing, writes no ledger rows and changes no stock on a clean state', () => {
    const result = plan(cleanSnapshot())

    expect(result.deleteOrders).toEqual([])
    expect(result.deleteOrderLines).toEqual([])
    expect(result.deleteProducts).toEqual([])
    expect(result.deleteCountsForProducts).toEqual([])
    expect(result.detachProducts).toEqual([])
    expect(result.deleteCategories).toEqual([])
    expect(result.deleteSuppliers).toEqual([])
    expect(result.writeHistory).toEqual([])
    expect(result.stockChanges).toEqual([])
  })

  it('still restates every demo row, so a second run is a no-op rather than a skip', () => {
    const result = plan(cleanSnapshot())
    expect(result.upsertCategories).toHaveLength(DEMO_DATA.categories.length)
    expect(result.upsertSuppliers).toHaveLength(DEMO_DATA.suppliers.length)
    expect(result.upsertProducts).toHaveLength(products.length)
    expect(result.upsertOrders).toHaveLength(orders.length)
    expect(result.upsertOrderLines).toHaveLength(orders.flatMap((o) => o.lines).length)
  })
})

describe('planDemoReset: first run', () => {
  const result = plan(EMPTY_SNAPSHOT)

  it('writes the delivery history once per received order', () => {
    const expected = orders
      .filter((o) => o.status === 'received')
      .flatMap((o) => o.lines.filter((l) => l.receivedQty! > 0))
    expect(result.writeHistory).toHaveLength(expected.length)
    for (const row of result.writeHistory) {
      expect(row.type).toBe('received')
      expect(row.organization_id).toBe(DEMO_ORG_ID)
      expect(row.quantity).toBeGreaterThan(0)
    }
  })

  it('backdates history and orders from the given time', () => {
    const rows = result.writeHistory.filter((r) => r.source === `purchase_order:${received.id}`)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.occurred_at).toBe('2026-11-20T12:00:00.000Z') // 21 days

    const upserted = result.upsertOrders.find((o) => o.id === received.id)!
    expect(upserted.created_at).toBe('2026-11-18T12:00:00.000Z') // 23 days
  })

  it('counts only products whose history does not already reach the target', () => {
    // Tequila: no history, target 0. Nothing to count.
    expect(result.stockChanges.map((c) => c.productId)).not.toContain(
      product('reposado-tequila').id
    )

    // Onion rings: 2 arrived in the short shipment, target 0.
    expect(result.stockChanges).toContainEqual({
      productId: product('onion-rings').id,
      recorded: '2',
      target: 0
    })

    // Vodka: no history, target 9.
    expect(result.stockChanges).toContainEqual({
      productId: product('house-vodka').id,
      recorded: '0',
      target: 9
    })
  })

  it('puts top categories before their sub-groups', () => {
    const firstChild = result.upsertCategories.findIndex((c) => c.parent_id !== null)
    const lastTop = result.upsertCategories.findLastIndex((c) => c.parent_id === null)
    expect(lastTop).toBeLessThan(firstChild)
  })

  it('never writes current_stock', () => {
    for (const row of result.upsertProducts) expect(row).not.toHaveProperty('current_stock')
  })
})

describe('planDemoReset: what a visitor changed', () => {
  it('renames a renamed demo product back', () => {
    // The snapshot carries no demo names to compare with: the plan restates the
    // demo values for every demo id, whatever the row says now.
    const vodka = product('house-vodka')
    const row = plan(cleanSnapshot()).upsertProducts.find((p) => p.id === vodka.id)!
    expect(row.name).toBe('House vodka')
    expect(row.par_min).toBe(vodka.parMin)
    expect(row.supplier_id).toBe(vodka.supplierId)
  })

  it('points a demo line back after a visitor moved it to their own product', () => {
    const snapshot = cleanSnapshot()
    const visitor = withVisitorProduct(snapshot, 'moved-to')
    const line = placed.lines[0]!
    snapshot.orderLines.find((l) => l.id === line.id)!.product_id = visitor

    const result = plan(snapshot)

    // Deleted and re-created with the same id, so the unique (order, product)
    // index can never collide mid-way.
    expect(result.deleteOrderLines).toContain(line.id)
    expect(result.upsertOrderLines.find((l) => l.id === line.id)!.product_id).toBe(line.productId)
  })

  it('handles two demo lines whose products were swapped', () => {
    const snapshot = cleanSnapshot()
    const [a, b] = placed.lines
    snapshot.orderLines.find((l) => l.id === a!.id)!.product_id = b!.productId
    snapshot.orderLines.find((l) => l.id === b!.id)!.product_id = a!.productId

    const result = plan(snapshot)
    expect(result.deleteOrderLines).toEqual(expect.arrayContaining([a!.id, b!.id]))
  })

  it('deletes lines a visitor added to a demo order', () => {
    const snapshot = cleanSnapshot()
    const extra = visitorId('extra-line')
    snapshot.orderLines.push({
      id: extra,
      purchase_order_id: placed.id,
      product_id: product('house-vodka').id
    })

    expect(plan(snapshot).deleteOrderLines).toEqual([extra])
  })

  it('deletes a visitor product whose only reference was a line on a demo order', () => {
    const snapshot = cleanSnapshot()
    const visitor = withVisitorProduct(snapshot, 'only-on-order')
    const line = visitorId('line-for-only-on-order')
    snapshot.orderLines.push({ id: line, purchase_order_id: placed.id, product_id: visitor })

    const result = plan(snapshot)
    expect(result.deleteOrderLines).toContain(line)
    expect(result.deleteProducts).toEqual([visitor])
    expect(result.detachProducts).toEqual([])
  })

  it('deletes a visitor product on a visitor order, along with the order', () => {
    const snapshot = cleanSnapshot()
    const visitor = withVisitorProduct(snapshot, 'on-visitor-order')
    const visitorOrder = visitorId('order')
    snapshot.orders.push({ id: visitorOrder })
    snapshot.orderLines.push({
      id: visitorId('order-line'),
      purchase_order_id: visitorOrder,
      product_id: visitor
    })

    const result = plan(snapshot)
    expect(result.deleteOrders).toEqual([visitorOrder])
    // The line cascades with its order rather than being deleted separately.
    expect(result.deleteOrderLines).toEqual([])
    expect(result.deleteProducts).toEqual([visitor])
  })

  it('deletes a visitor product with no history, and its counts first', () => {
    const snapshot = cleanSnapshot()
    const plain = withVisitorProduct(snapshot, 'plain')
    const counted = withVisitorProduct(snapshot, 'counted-at-zero')
    snapshot.countedProductIds.push(counted)

    const result = plan(snapshot)
    expect(result.deleteProducts).toEqual([plain, counted])
    expect(result.deleteCountsForProducts).toEqual([counted])
  })

  it('keeps a visitor product with ledger rows, detaches it and counts it to zero', () => {
    const snapshot = cleanSnapshot()
    const visitor = withVisitorProduct(snapshot, 'with-stock')
    snapshot.ledger.push({ product_id: visitor, quantity: 5, source: 'count' })
    snapshot.countedProductIds.push(visitor)
    // It was also on a visitor order; that does not change the outcome.
    const visitorOrder = visitorId('stock-order')
    snapshot.orders.push({ id: visitorOrder })
    snapshot.orderLines.push({
      id: visitorId('stock-line'),
      purchase_order_id: visitorOrder,
      product_id: visitor
    })

    const result = plan(snapshot)
    expect(result.deleteProducts).toEqual([])
    expect(result.deleteCountsForProducts).toEqual([])
    expect(result.detachProducts).toEqual([visitor])
    expect(result.stockChanges).toEqual([{ productId: visitor, recorded: '5', target: 0 }])
  })

  it('keeps a kept product detached without counting it again once it is at zero', () => {
    const snapshot = cleanSnapshot()
    const visitor = withVisitorProduct(snapshot, 'already-zero')
    snapshot.ledger.push({ product_id: visitor, quantity: 5, source: 'count' })
    snapshot.ledger.push({ product_id: visitor, quantity: -5, source: 'count' })

    const result = plan(snapshot)
    expect(result.detachProducts).toEqual([visitor])
    expect(result.stockChanges).toEqual([])
  })

  it('stops, naming the product, when a line it cannot account for still points at it', () => {
    const snapshot = cleanSnapshot()
    const visitor = withVisitorProduct(snapshot, 'mystery')
    // A line on an order the snapshot never saw, e.g. created mid-read.
    snapshot.orderLines.push({
      id: visitorId('mystery-line'),
      purchase_order_id: visitorId('unseen-order'),
      product_id: visitor
    })

    expect(() => plan(snapshot)).toThrow(/Visitor mystery.*cannot account for/)
  })

  it('recreates a deleted demo order without writing its history twice', () => {
    const snapshot = cleanSnapshot()
    snapshot.orders = snapshot.orders.filter((o) => o.id !== received.id)
    snapshot.orderLines = snapshot.orderLines.filter((l) => l.purchase_order_id !== received.id)

    const result = plan(snapshot)
    expect(result.upsertOrders.map((o) => o.id)).toContain(received.id)
    expect(result.upsertOrderLines.filter((l) => l.purchase_order_id === received.id)).toHaveLength(
      received.lines.length
    )
    expect(result.writeHistory).toEqual([])
    expect(result.stockChanges).toEqual([])
  })

  it('puts a received placed order back to placed, and counts its stock back', () => {
    const snapshot = cleanSnapshot()
    // The guest received it: confirm_delivery wrote these rows.
    for (const line of placed.lines) {
      snapshot.ledger.push({
        product_id: line.productId,
        quantity: line.orderedQty,
        source: `purchase_order:${placed.id}`
      })
    }

    const result = plan(snapshot)
    expect(result.upsertOrders.find((o) => o.id === placed.id)!.status).toBe('placed')
    for (const row of result.upsertOrderLines.filter((l) => l.purchase_order_id === placed.id)) {
      expect(row.received_qty).toBeNull()
    }
    // Not "history": the open order has none, so nothing is written for it.
    expect(result.writeHistory).toEqual([])
    expect(result.stockChanges.map((c) => c.productId).sort()).toEqual(
      placed.lines.map((l) => l.productId).sort()
    )
    for (const change of result.stockChanges) {
      expect(change.target).toBe(products.find((p) => p.id === change.productId)!.targetStock)
    }
  })

  it('counts only the products that drifted', () => {
    const snapshot = cleanSnapshot()
    const vodka = product('house-vodka')
    snapshot.ledger.push({ product_id: vodka.id, quantity: -2.5, source: 'count' })

    expect(plan(snapshot).stockChanges).toEqual([
      { productId: vodka.id, recorded: '6.5', target: 9 }
    ])
  })

  it('deletes suppliers and categories a visitor added, and only those', () => {
    const snapshot = cleanSnapshot()
    const supplier = visitorId('supplier')
    const parent = visitorId('category-parent')
    const child = visitorId('category-child')
    snapshot.suppliers.push({ id: supplier })
    snapshot.categories.push({ id: parent }, { id: child })

    const result = plan(snapshot)
    expect(result.deleteSuppliers).toEqual([supplier])
    expect(result.deleteCategories).toEqual([parent, child])
  })

  it('restores a demo supplier or category a visitor deleted', () => {
    const snapshot = cleanSnapshot()
    const supplier = DEMO_DATA.suppliers[0]!
    snapshot.suppliers = snapshot.suppliers.filter((s) => s.id !== supplier.id)

    const result = plan(snapshot)
    expect(result.upsertSuppliers.find((s) => s.id === supplier.id)!.name).toBe(supplier.name)
    expect(result.deleteSuppliers).toEqual([])
  })

  it('scopes every row it writes to Demo Kitchen', () => {
    const result = plan(EMPTY_SNAPSHOT)
    const rows = [
      ...result.upsertCategories,
      ...result.upsertSuppliers,
      ...result.upsertProducts,
      ...result.upsertOrders,
      ...result.upsertOrderLines,
      ...result.writeHistory
    ]
    for (const row of rows) expect(row.organization_id).toBe(DEMO_ORG_ID)
  })
})

describe('exact stock arithmetic', () => {
  it('does not see drift that floating point would invent', () => {
    // 0.1 + 0.2 is 0.30000000000000004 as a float. Postgres says 0.3.
    const snapshot = cleanSnapshot()
    const irish = product('irish-whiskey') // target 3.25
    snapshot.ledger = snapshot.ledger.filter((t) => t.product_id !== irish.id)
    snapshot.ledger.push(
      { product_id: irish.id, quantity: 0.1, source: 'count' },
      { product_id: irish.id, quantity: 0.2, source: 'count' },
      { product_id: irish.id, quantity: '2.95', source: 'count' }
    )

    expect(plan(snapshot).stockChanges).toEqual([])
  })

  it('reads the forms numeric values arrive in', () => {
    const { toDecimal, addDecimal, formatDecimal, equalDecimal } = _decimal
    expect(formatDecimal(toDecimal('6.500'))).toBe('6.5')
    expect(formatDecimal(toDecimal(-0.25))).toBe('-0.25')
    expect(formatDecimal(toDecimal(1e-7))).toBe('0.0000001')
    expect(formatDecimal(toDecimal('1.5e3'))).toBe('1500')
    expect(formatDecimal(addDecimal(toDecimal(-3), toDecimal('0.75')))).toBe('-2.25')
    expect(equalDecimal(toDecimal('2.0'), toDecimal(2))).toBe(true)
    expect(() => toDecimal('abc')).toThrow()
    expect(() => toDecimal('')).toThrow()
  })
})

describe('assertDemoOrganization', () => {
  const demo = { id: DEMO_ORG_ID, name: DEMO_ORG_NAME }
  const guest = stableId('test:guest')

  it('returns the only member, or null before the guest exists', () => {
    expect(assertDemoOrganization(demo, [guest])).toBe(guest)
    expect(assertDemoOrganization(demo, [])).toBeNull()
    expect(assertDemoOrganization(demo, [guest], guest)).toBe(guest)
  })

  it('refuses a missing organization', () => {
    expect(() => assertDemoOrganization(null, [])).toThrow(/--create/)
  })

  it('refuses any other organization id', () => {
    const other = { id: stableId('test:venue'), name: DEMO_ORG_NAME }
    expect(() => assertDemoOrganization(other, [])).toThrow(/only ever touches/)
  })

  it('refuses the demo id under another name', () => {
    expect(() => assertDemoOrganization({ id: DEMO_ORG_ID, name: 'Pine Hollow' }, [])).toThrow(
      /named "Pine Hollow"/
    )
  })

  it('refuses an organization with more than one member', () => {
    expect(() => assertDemoOrganization(demo, [guest, stableId('test:person')])).toThrow(
      /2 members/
    )
  })

  it('refuses a member who is not the guest', () => {
    expect(() => assertDemoOrganization(demo, [stableId('test:person')], guest)).toThrow(
      /not the guest/
    )
  })
})

describe('assertGuestOnlyInDemo', () => {
  it('accepts a guest in Demo Kitchen only, or not yet a member anywhere', () => {
    expect(() => assertGuestOnlyInDemo([DEMO_ORG_ID])).not.toThrow()
    expect(() => assertGuestOnlyInDemo([])).not.toThrow()
  })

  it('refuses a guest who belongs to another organization', () => {
    const venue = stableId('test:venue')
    expect(() => assertGuestOnlyInDemo([DEMO_ORG_ID, venue])).toThrow(venue)
  })
})
