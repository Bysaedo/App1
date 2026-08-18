import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  seedSupplier,
  serviceClient,
  currentStock,
  ledgerSum,
  transactionsFor,
  type TestOrg
} from './helpers'

/**
 * The whole loop, end to end: what is low -> place it -> receive it -> stock.
 *
 * Each stage is covered on its own elsewhere. This exists because the seams
 * between them are where a real order goes wrong — a suggestion that does not
 * survive being placed, or a delivery whose quantities do not reach the ledger.
 */
describe('order and receive loop', () => {
  let org: TestOrg
  let supplierId: string

  beforeAll(async () => {
    org = await createTestOrg('loop')
    supplierId = (await seedSupplier(org, 'Coastal Beverage')).id
  })

  async function placeFromSuggestion(overrides: Record<string, number> = {}) {
    const { data: rows, error } = await org.client.rpc('generate_suggested_order', {
      p_organization_id: org.id
    })
    if (error) throw new Error(error.message)

    const lines = (rows ?? []).map((row) => ({
      product_id: row.product_id,
      suggested_qty: Number(row.suggested_qty),
      ordered_qty: overrides[row.product_id] ?? Number(row.suggested_qty)
    }))

    const { data: order } = await org.client
      .from('purchase_orders')
      .insert({ organization_id: org.id, supplier_id: supplierId, status: 'placed' })
      .select('id')
      .single()

    await org.client.from('purchase_order_lines').insert(
      lines.map((line) => ({
        organization_id: org.id,
        purchase_order_id: order!.id,
        product_id: line.product_id,
        suggested_qty: line.suggested_qty,
        ordered_qty: line.ordered_qty
      }))
    )

    const { data: stored } = await org.client
      .from('purchase_order_lines')
      .select('id, product_id, ordered_qty')
      .eq('purchase_order_id', order!.id)

    return { orderId: order!.id, lines: stored! }
  }

  it('carries a suggestion through to stock on the shelf', async () => {
    const gin = await seedProduct(org, {
      name: 'loop gin',
      supplier_id: supplierId,
      par_min: 4,
      par_max: 12,
      openingStock: 2
    })

    const { orderId, lines } = await placeFromSuggestion()
    expect(lines).toHaveLength(1)
    // par_max 12 less the 2 on hand.
    expect(Number(lines[0]!.ordered_qty)).toBe(10)

    // The delivery arrives complete, which is one press of Confirm.
    const { error } = await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: orderId,
      p_lines: lines.map((l) => ({ line_id: l.id, received_qty: Number(l.ordered_qty) }))
    })
    expect(error).toBeNull()

    expect(await currentStock(gin.id)).toBe(12)
    expect(await currentStock(gin.id)).toBe(await ledgerSum(gin.id))

    const received = (await transactionsFor(gin.id)).filter((t) => t.type === 'received')
    expect(received).toHaveLength(1)
    expect(Number(received[0]!.quantity)).toBe(10)
    expect(received[0]!.source).toBe(`purchase_order:${orderId}`)
  })

  it('closes the order so it leaves the waiting list', async () => {
    await seedProduct(org, {
      name: 'loop tonic',
      supplier_id: supplierId,
      par_min: 3,
      par_max: 9,
      openingStock: 1
    })

    const { orderId, lines } = await placeFromSuggestion()
    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: orderId,
      p_lines: lines.map((l) => ({ line_id: l.id, received_qty: Number(l.ordered_qty) }))
    })

    // What the receive list reads.
    const { data: stillOpen } = await org.client
      .from('purchase_orders')
      .select('id')
      .eq('organization_id', org.id)
      .eq('status', 'placed')

    expect((stillOpen ?? []).some((o) => o.id === orderId)).toBe(false)
  })

  it('credits only what turned up when a line is short', async () => {
    const beer = await seedProduct(org, {
      name: 'loop beer',
      supplier_id: supplierId,
      par_min: 10,
      par_max: 30,
      openingStock: 4
    })

    const { orderId, lines } = await placeFromSuggestion()
    const line = lines.find((l) => l.product_id === beer.id)!
    expect(Number(line.ordered_qty)).toBe(26)

    // Ordered 26, only 20 came off the van.
    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: orderId,
      p_lines: lines.map((l) => ({
        line_id: l.id,
        received_qty: l.id === line.id ? 20 : Number(l.ordered_qty)
      }))
    })

    // The ledger follows the shelf, not the paperwork.
    expect(await currentStock(beer.id)).toBe(24)
    expect(await currentStock(beer.id)).toBe(await ledgerSum(beer.id))

    const { data: stored } = await serviceClient()
      .from('purchase_order_lines')
      .select('ordered_qty, received_qty')
      .eq('id', line.id)
      .single()
    expect(Number(stored!.ordered_qty)).toBe(26)
    expect(Number(stored!.received_qty)).toBe(20)
  })

  it('rolls the shortfall into the next suggestion rather than reopening the order', async () => {
    // The decision behind not building partial receiving: a short delivery
    // leaves the product below par, so it simply comes back next time.
    const wine = await seedProduct(org, {
      name: 'loop wine',
      supplier_id: supplierId,
      par_min: 8,
      par_max: 20,
      openingStock: 0
    })

    const { orderId, lines } = await placeFromSuggestion()
    const line = lines.find((l) => l.product_id === wine.id)!

    // Ordered 20, two arrived.
    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: orderId,
      p_lines: lines.map((l) => ({
        line_id: l.id,
        received_qty: l.id === line.id ? 2 : Number(l.ordered_qty)
      }))
    })

    expect(await currentStock(wine.id)).toBe(2)

    const { data: again } = await org.client.rpc('generate_suggested_order', {
      p_organization_id: org.id
    })
    const row = (again ?? []).find((r) => r.product_id === wine.id)
    expect(row, 'still below par, so still suggested').toBeDefined()
    expect(Number(row!.suggested_qty)).toBe(18)
  })

  it('records a line that did not arrive at all without touching its stock', async () => {
    const rum = await seedProduct(org, {
      name: 'loop rum',
      supplier_id: supplierId,
      par_min: 5,
      par_max: 15,
      openingStock: 3
    })

    const { orderId, lines } = await placeFromSuggestion()
    const line = lines.find((l) => l.product_id === rum.id)!

    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: orderId,
      p_lines: lines.map((l) => ({
        line_id: l.id,
        received_qty: l.id === line.id ? 0 : Number(l.ordered_qty)
      }))
    })

    expect(await currentStock(rum.id)).toBe(3)
    // Zero received is recorded on the line, but writes no ledger row — a
    // zero-quantity transaction would be noise in a trail meant to be read.
    expect((await transactionsFor(rum.id)).filter((t) => t.type === 'received')).toEqual([])

    const { data: stored } = await serviceClient()
      .from('purchase_order_lines')
      .select('received_qty')
      .eq('id', line.id)
      .single()
    expect(Number(stored!.received_qty)).toBe(0)
  })

  it('submits every line exactly once, the way the screen builds the payload', async () => {
    // The screen maps over the order's own lines rather than over the ones she
    // edited, which is what guarantees the set is complete and unique.
    const a = await seedProduct(org, {
      name: 'payload a',
      supplier_id: supplierId,
      par_min: 2,
      par_max: 6,
      openingStock: 0
    })
    const b = await seedProduct(org, {
      name: 'payload b',
      supplier_id: supplierId,
      par_min: 2,
      par_max: 6,
      openingStock: 0
    })

    const { orderId, lines } = await placeFromSuggestion()
    const forThisOrder = lines.filter((l) => [a.id, b.id].includes(l.product_id))
    expect(forThisOrder.length).toBeGreaterThanOrEqual(2)

    // Only one line was touched; the rest still travel at their ordered figure.
    const edited = new Map([[forThisOrder[0]!.id, 1]])
    const payload = lines.map((l) => ({
      line_id: l.id,
      received_qty: edited.get(l.id) ?? Number(l.ordered_qty)
    }))

    expect(new Set(payload.map((p) => p.line_id)).size).toBe(payload.length)
    expect(payload).toHaveLength(lines.length)

    const { error } = await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: orderId,
      p_lines: payload
    })
    expect(error).toBeNull()
  })
})
