import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  seedSupplier,
  serviceClient,
  currentStock,
  anonClient,
  type TestOrg
} from './helpers'

/**
 * Placing a suggested order.
 *
 * The properties worth holding onto are that both quantities survive — what the
 * app suggested and what she actually ordered — and that placing moves no
 * stock. Stock moves when a delivery is received, and nowhere else; an order
 * that credited stock on placement would have the bar believing it had drink it
 * has not been given yet.
 */
describe('placing an order', () => {
  let org: TestOrg
  let supplierId: string

  beforeAll(async () => {
    org = await createTestOrg('place')
    supplierId = (await seedSupplier(org, 'Coastal Beverage')).id
  })

  async function place(
    lines: Array<{ product_id: string; suggested_qty: number; ordered_qty: number }>
  ) {
    const { data: order, error } = await org.client
      .from('purchase_orders')
      .insert({ organization_id: org.id, supplier_id: supplierId, status: 'placed' })
      .select('id')
      .single()
    if (error) return { error }

    const { error: lineError } = await org.client.from('purchase_order_lines').insert(
      lines.map((line) => ({
        organization_id: org.id,
        purchase_order_id: order!.id,
        product_id: line.product_id,
        suggested_qty: line.suggested_qty,
        ordered_qty: line.ordered_qty
      }))
    )
    return { orderId: order!.id, error: lineError }
  }

  it('records the order as placed, not as a draft', async () => {
    const gin = await seedProduct(org, { par_min: 4, par_max: 12, openingStock: 2 })
    const { orderId, error } = await place([
      { product_id: gin.id, suggested_qty: 10, ordered_qty: 10 }
    ])

    expect(error).toBeNull()
    const { data } = await serviceClient()
      .from('purchase_orders')
      .select('status')
      .eq('id', orderId!)
      .single()
    expect(data!.status).toBe('placed')
  })

  it('keeps both the suggestion and the decision when she overrides it', async () => {
    // The case the two columns exist for: an event coming up, so she orders
    // more than the shortfall. Losing the original would make it impossible to
    // tell later whether the suggestion was any good.
    const beer = await seedProduct(org, { par_min: 10, par_max: 40, openingStock: 5 })
    const { orderId } = await place([{ product_id: beer.id, suggested_qty: 35, ordered_qty: 60 }])

    const { data } = await serviceClient()
      .from('purchase_order_lines')
      .select('suggested_qty, ordered_qty')
      .eq('purchase_order_id', orderId!)
      .single()

    expect(Number(data!.suggested_qty)).toBe(35)
    expect(Number(data!.ordered_qty)).toBe(60)
  })

  it('records a product she added herself with no suggestion behind it', async () => {
    // suggested_qty zero says plainly that the app did not propose this.
    const nuts = await seedProduct(org, { openingStock: 3 })
    const { orderId, error } = await place([
      { product_id: nuts.id, suggested_qty: 0, ordered_qty: 2 }
    ])

    expect(error).toBeNull()
    const { data } = await serviceClient()
      .from('purchase_order_lines')
      .select('suggested_qty, ordered_qty')
      .eq('purchase_order_id', orderId!)
      .single()
    expect(Number(data!.suggested_qty)).toBe(0)
    expect(Number(data!.ordered_qty)).toBe(2)
  })

  it('moves no stock', async () => {
    // Ordering is a promise, not a delivery.
    const rum = await seedProduct(org, { par_min: 4, par_max: 12, openingStock: 2 })
    await place([{ product_id: rum.id, suggested_qty: 10, ordered_qty: 10 }])
    expect(await currentStock(rum.id)).toBe(2)
  })

  it('shows up as an open order with its lines', async () => {
    const a = await seedProduct(org, { name: 'open-a' })
    const b = await seedProduct(org, { name: 'open-b' })
    const { orderId } = await place([
      { product_id: a.id, suggested_qty: 5, ordered_qty: 5 },
      { product_id: b.id, suggested_qty: 3, ordered_qty: 4 }
    ])

    // What the orders screen reads to build its "on its way" list.
    const { data } = await org.client
      .from('purchase_orders')
      .select(
        'id, status, supplier:suppliers!purchase_orders_supplier_fkey(name), lines:purchase_order_lines!purchase_order_lines_order_fkey(ordered_qty)'
      )
      .eq('id', orderId!)
      .single()

    expect(data!.status).toBe('placed')
    expect(data!.lines).toHaveLength(2)
    const total = data!.lines.reduce((sum, l) => sum + Number(l.ordered_qty), 0)
    expect(total).toBe(9)
  })

  it('rejects a negative ordered quantity', async () => {
    const item = await seedProduct(org)
    const { error } = await place([{ product_id: item.id, suggested_qty: 1, ordered_qty: -3 }])
    expect(error).not.toBeNull()
  })

  it('refuses to order a product belonging to another organization', async () => {
    // Product ids come from the browser, so RLS and the composite foreign key
    // are what stop a tampered payload reaching someone else's shelves.
    const other = await createTestOrg('place-other')
    const theirs = await seedProduct(other, { name: 'theirs' })

    const { error } = await place([{ product_id: theirs.id, suggested_qty: 1, ordered_qty: 1 }])
    expect(error).not.toBeNull()
  })

  it('refuses a signed-out caller', async () => {
    const item = await seedProduct(org)
    const { error } = await anonClient()
      .from('purchase_orders')
      .insert({ organization_id: org.id, supplier_id: supplierId, status: 'placed' })
      .select('id')
      .single()
    expect(error).not.toBeNull()
    void item
  })

  it('still suggests a product that is already on an open order', async () => {
    // Not a bug — stock does not move until the delivery arrives, so the
    // product is genuinely still below par. The screen marks it rather than
    // hiding it, because a second case before the first lands is a real order.
    const tonic = await seedProduct(org, { par_min: 10, par_max: 30, openingStock: 2 })
    await place([{ product_id: tonic.id, suggested_qty: 28, ordered_qty: 28 }])

    const { data } = await org.client.rpc('generate_suggested_order', {
      p_organization_id: org.id
    })
    expect((data ?? []).some((row) => row.product_id === tonic.id)).toBe(true)
  })
})
