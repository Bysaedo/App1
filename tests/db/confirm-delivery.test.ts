import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  seedSupplier,
  seedOrder,
  serviceClient,
  currentStock,
  ledgerSum,
  transactionsFor,
  anonClient,
  type TestOrg
} from './helpers'

describe('confirm_delivery', () => {
  let org: TestOrg
  let supplierId: string

  beforeAll(async () => {
    org = await createTestOrg('delivery')
    supplierId = (await seedSupplier(org, 'Coastal Beverage')).id
  })

  it('credits stock and closes the order', async () => {
    const gin = await seedProduct(org, { name: 'gin' })
    const vodka = await seedProduct(org, { name: 'vodka' })
    const order = await seedOrder(org, supplierId, [
      { product_id: gin.id, ordered_qty: 6 },
      { product_id: vodka.id, ordered_qty: 4 }
    ])

    const { data, error } = await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: order.id,
      p_lines: [
        { line_id: order.lineIds[0], received_qty: 6 },
        { line_id: order.lineIds[1], received_qty: 4 }
      ]
    })

    expect(error).toBeNull()
    expect(data).toMatchObject({ lines_confirmed: 2, transactions_written: 2, total_received: 10 })

    expect(await currentStock(gin.id)).toBe(6)
    expect(await currentStock(vodka.id)).toBe(4)

    const { data: updated } = await serviceClient()
      .from('purchase_orders')
      .select('status')
      .eq('id', order.id)
      .single()
    expect(updated!.status).toBe('received')
  })

  it('records a short shipment as what actually arrived', async () => {
    // Ordered 12, six turned up. The ledger must reflect the shelf, not the order.
    const beer = await seedProduct(org, { name: 'beer' })
    const order = await seedOrder(org, supplierId, [{ product_id: beer.id, ordered_qty: 12 }])

    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: order.id,
      p_lines: [{ line_id: order.lineIds[0], received_qty: 6 }]
    })

    expect(await currentStock(beer.id)).toBe(6)

    const { data: line } = await serviceClient()
      .from('purchase_order_lines')
      .select('ordered_qty, received_qty')
      .eq('id', order.lineIds[0]!)
      .single()
    expect(Number(line!.ordered_qty)).toBe(12)
    expect(Number(line!.received_qty)).toBe(6)
  })

  it('records a line where nothing arrived, without writing a ledger row', async () => {
    const wine = await seedProduct(org, { name: 'wine' })
    const order = await seedOrder(org, supplierId, [{ product_id: wine.id, ordered_qty: 6 }])

    const { data } = await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: order.id,
      p_lines: [{ line_id: order.lineIds[0], received_qty: 0 }]
    })

    // The zero is recorded on the line, but a zero-quantity transaction would
    // be noise in an audit trail that exists to be read.
    expect(data).toMatchObject({ lines_confirmed: 1, transactions_written: 0 })
    expect(await transactionsFor(wine.id)).toEqual([])
    expect(await currentStock(wine.id)).toBe(0)
  })

  it('accepts an over-delivery', async () => {
    // Suppliers do send more than was ordered. Refusing to record it would
    // leave the ledger disagreeing with the shelf.
    const tonic = await seedProduct(org, { name: 'tonic' })
    const order = await seedOrder(org, supplierId, [{ product_id: tonic.id, ordered_qty: 6 }])

    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: order.id,
      p_lines: [{ line_id: order.lineIds[0], received_qty: 9 }]
    })

    expect(await currentStock(tonic.id)).toBe(9)
  })

  it('tags the transaction with the order it came from', async () => {
    const rum = await seedProduct(org, { name: 'rum' })
    const order = await seedOrder(org, supplierId, [{ product_id: rum.id, ordered_qty: 3 }])

    await org.client.rpc('confirm_delivery', {
      p_purchase_order_id: order.id,
      p_lines: [{ line_id: order.lineIds[0], received_qty: 3 }]
    })

    const rows = await transactionsFor(rum.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.type).toBe('received')
    expect(rows[0]!.source).toBe(`purchase_order:${order.id}`)
  })

  // ---------------------------------------------------------------------
  describe('atomicity', () => {
    it('rolls back completely when a later line fails', async () => {
      // Constructed so the failure lands AFTER real work has been done.
      // confirm_delivery applies lines ordered by product_id, so seeding three
      // products and putting the invalid quantity on the highest id guarantees
      // two valid inserts have already happened when the exception fires.
      // Without a transaction, those two would survive.
      const products = await Promise.all([
        seedProduct(org, { name: 'rollback-a' }),
        seedProduct(org, { name: 'rollback-b' }),
        seedProduct(org, { name: 'rollback-c' })
      ])
      const sorted = [...products].sort((a, b) => a.id.localeCompare(b.id))
      const doomed = sorted.at(-1)!

      const order = await seedOrder(
        org,
        supplierId,
        sorted.map((p) => ({ product_id: p.id, ordered_qty: 5 }))
      )

      // Line ids come back in insert order, so map them to their product.
      const { data: lines } = await serviceClient()
        .from('purchase_order_lines')
        .select('id, product_id')
        .eq('purchase_order_id', order.id)

      const payload = lines!.map((line) => ({
        line_id: line.id,
        // Only the last product processed is invalid.
        received_qty: line.product_id === doomed.id ? -1 : 5
      }))

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: payload
      })

      expect(error).not.toBeNull()
      expect(error!.message).toMatch(/negative/i)

      // Nothing survived: no stock, no ledger rows, no received quantities,
      // and the order is still open for another attempt.
      for (const product of sorted) {
        expect(await currentStock(product.id), `stock for ${product.name}`).toBe(0)
        expect(await transactionsFor(product.id), `ledger for ${product.name}`).toEqual([])
      }

      const { data: after } = await serviceClient()
        .from('purchase_orders')
        .select('status')
        .eq('id', order.id)
        .single()
      expect(after!.status).toBe('placed')

      const { data: afterLines } = await serviceClient()
        .from('purchase_order_lines')
        .select('received_qty')
        .eq('purchase_order_id', order.id)
      expect(afterLines!.every((l) => l.received_qty === null)).toBe(true)
    })

    it('cannot be applied twice', async () => {
      // A retry after a timeout must not credit the stock again.
      const brandy = await seedProduct(org, { name: 'brandy' })
      const order = await seedOrder(org, supplierId, [{ product_id: brandy.id, ordered_qty: 8 }])
      const payload = [{ line_id: order.lineIds[0], received_qty: 8 }]

      const first = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: payload
      })
      expect(first.error).toBeNull()

      const second = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: payload
      })
      expect(second.error).not.toBeNull()
      expect(second.error!.message).toMatch(/cannot be received/i)

      expect(await currentStock(brandy.id)).toBe(8)
    })

    it('leaves the ledger and the cache in agreement afterwards', async () => {
      const whisky = await seedProduct(org, { name: 'whisky', openingStock: 2 })
      const order = await seedOrder(org, supplierId, [{ product_id: whisky.id, ordered_qty: 4 }])

      await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: [{ line_id: order.lineIds[0], received_qty: 4 }]
      })

      expect(await currentStock(whisky.id)).toBe(6)
      expect(await currentStock(whisky.id)).toBe(await ledgerSum(whisky.id))
    })
  })

  // ---------------------------------------------------------------------
  describe('validation', () => {
    it('rejects an order that is not placed', async () => {
      const item = await seedProduct(org)
      const draft = await seedOrder(
        org,
        supplierId,
        [{ product_id: item.id, ordered_qty: 1 }],
        'suggested'
      )

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: draft.id,
        p_lines: [{ line_id: draft.lineIds[0], received_qty: 1 }]
      })
      expect(error!.message).toMatch(/only a placed order can be received/i)
    })

    it('rejects a missing line', async () => {
      // The alternative — treating an omitted line as "nothing arrived" — turns
      // a UI bug that drops a line into silent stock loss.
      const a = await seedProduct(org)
      const b = await seedProduct(org)
      const order = await seedOrder(org, supplierId, [
        { product_id: a.id, ordered_qty: 2 },
        { product_id: b.id, ordered_qty: 2 }
      ])

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: [{ line_id: order.lineIds[0], received_qty: 2 }]
      })
      expect(error!.message).toMatch(/every line on the order/i)
      expect(await currentStock(a.id)).toBe(0)
    })

    it('rejects a duplicated line', async () => {
      const a = await seedProduct(org)
      const b = await seedProduct(org)
      const order = await seedOrder(org, supplierId, [
        { product_id: a.id, ordered_qty: 2 },
        { product_id: b.id, ordered_qty: 2 }
      ])

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: [
          { line_id: order.lineIds[0], received_qty: 2 },
          { line_id: order.lineIds[0], received_qty: 2 }
        ]
      })
      expect(error!.message).toMatch(/more than once/i)
    })

    it('rejects a line from a different order', async () => {
      const a = await seedProduct(org)
      const b = await seedProduct(org)
      const mine = await seedOrder(org, supplierId, [{ product_id: a.id, ordered_qty: 1 }])
      const other = await seedOrder(org, supplierId, [{ product_id: b.id, ordered_qty: 1 }])

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: mine.id,
        p_lines: [{ line_id: other.lineIds[0], received_qty: 1 }]
      })
      expect(error).not.toBeNull()
    })

    it('rejects a missing received_qty', async () => {
      const item = await seedProduct(org)
      const order = await seedOrder(org, supplierId, [{ product_id: item.id, ordered_qty: 1 }])

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: [{ line_id: order.lineIds[0] }]
      })
      expect(error!.message).toMatch(/missing received_qty/i)
    })

    it('rejects a payload that is not an array', async () => {
      const item = await seedProduct(org)
      const order = await seedOrder(org, supplierId, [{ product_id: item.id, ordered_qty: 1 }])

      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: { line_id: order.lineIds[0], received_qty: 1 }
      })
      expect(error!.message).toMatch(/must be a JSON array/i)
    })

    it('reports a missing order without leaking whether it exists', async () => {
      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: '00000000-0000-0000-0000-000000000000',
        p_lines: []
      })
      expect(error!.message).toMatch(/was not found/i)
    })
  })

  // ---------------------------------------------------------------------
  describe('RLS', () => {
    it("cannot receive another organization's order", async () => {
      const other = await createTestOrg('delivery-other')
      const theirSupplier = await seedSupplier(other)
      const theirProduct = await seedProduct(other, { name: 'their stock' })
      const theirOrder = await seedOrder(other, theirSupplier.id, [
        { product_id: theirProduct.id, ordered_qty: 10 }
      ])

      // Reported as not found, which is also what stops it confirming that a
      // given order id exists in some other tenant.
      const { error } = await org.client.rpc('confirm_delivery', {
        p_purchase_order_id: theirOrder.id,
        p_lines: [{ line_id: theirOrder.lineIds[0], received_qty: 10 }]
      })
      expect(error).not.toBeNull()
      expect(error!.message).toMatch(/was not found/i)

      expect(await currentStock(theirProduct.id)).toBe(0)
    })

    it('rejects a signed-out caller', async () => {
      const item = await seedProduct(org)
      const order = await seedOrder(org, supplierId, [{ product_id: item.id, ordered_qty: 1 }])

      const { error } = await anonClient().rpc('confirm_delivery', {
        p_purchase_order_id: order.id,
        p_lines: [{ line_id: order.lineIds[0], received_qty: 1 }]
      })
      expect(error).not.toBeNull()
      expect(await currentStock(item.id)).toBe(0)
    })
  })
})
