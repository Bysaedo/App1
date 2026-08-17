import { describe, it, expect, beforeAll } from 'vitest'
import { createTestOrg, serviceClient, currentStock, ledgerSum, type TestOrg } from './helpers'
import {
  enqueueEdit,
  splitBatch,
  runWithConcurrency,
  type PendingEdit
} from '../../app/utils/editQueue'

/**
 * The batching path behind inline editing, against the real database.
 *
 * A weekly count is roughly sixty numbers typed in sequence, and the whole
 * design rests on collapsing those into a handful of apply_count calls. The
 * things worth proving are that a batch of that size actually lands, that the
 * ledger still equals the cache afterwards, and that the queue's de-duplication
 * is doing real work rather than being a theoretical nicety.
 */
describe('inline editing at count scale', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('inline')
  })

  /** Bulk-inserts products; one insert per product would dominate the run time. */
  async function seedMany(count: number, openingStock = 0) {
    const admin = serviceClient()
    const rows = Array.from({ length: count }, (_, i) => ({
      organization_id: org.id,
      name: `bulk-${count}-${i}-${Math.random().toString(36).slice(2, 8)}`,
      stock_unit: 'each',
      par_min: 4,
      par_max: 12
    }))

    const { data, error } = await admin.from('products').insert(rows).select('id')
    if (error) throw new Error(error.message)
    const ids = data!.map((r) => r.id)

    if (openingStock !== 0) {
      const { error: txError } = await admin.from('inventory_transactions').insert(
        ids.map((id) => ({
          organization_id: org.id,
          product_id: id,
          type: 'adjusted' as const,
          quantity: openingStock
        }))
      )
      if (txError) throw new Error(txError.message)
    }

    return ids
  }

  it('applies a sixty-product count in one call', async () => {
    const ids = await seedMany(60, 10)
    const counted = ids.map((id, i) => ({ product_id: id, counted_qty: i % 13 }))

    const started = Date.now()
    const { data, error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: counted
    })
    const elapsed = Date.now() - started

    expect(error).toBeNull()
    expect(data).toMatchObject({ products_counted: 60 })

    // Every product landed on exactly what was typed.
    for (const [index, id] of ids.entries()) {
      expect(await currentStock(id), `product ${index}`).toBe(index % 13)
    }

    // Not a performance guarantee, just a guard against something pathological
    // like a round trip per row hiding inside the RPC.
    expect(elapsed).toBeLessThan(10_000)
  })

  it('keeps the ledger and the cache in agreement across a whole count', async () => {
    const ids = await seedMany(40, 5)
    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: ids.map((id, i) => ({ product_id: id, counted_qty: i * 0.25 }))
    })

    for (const id of ids) {
      expect(await currentStock(id)).toBe(await ledgerSum(id))
    }
  })

  it('handles the whole inventory in a single batch', async () => {
    // The upper bound: the manager filters to "All" and counts everything.
    const ids = await seedMany(309, 1)
    const { data, error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: ids.map((id, i) => ({ product_id: id, counted_qty: (i % 7) + 1 }))
    })

    expect(error).toBeNull()
    expect(data).toMatchObject({ products_counted: 309 })
    expect(await currentStock(ids[0]!)).toBe(1)
    expect(await currentStock(ids[308]!)).toBe((308 % 7) + 1)
  })

  it('rejects a batch naming the same product twice', async () => {
    // This is why enqueueEdit replaces rather than appends. Without it, someone
    // typing 7 then correcting to 9 would send both and lose the entire batch.
    const [id] = await seedMany(1)
    const { error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [
        { product_id: id, counted_qty: 7 },
        { product_id: id, counted_qty: 9 }
      ]
    })

    expect(error).not.toBeNull()
    expect(error!.message).toMatch(/more than once/i)
  })

  it('sends only the latest value when a product is corrected mid-count', async () => {
    // The same sequence, but routed through the queue the UI actually uses.
    const [id] = await seedMany(1, 3)

    let queue: PendingEdit[] = []
    for (const value of [7, 8, 9]) {
      queue = enqueueEdit(queue, { productId: id, field: 'current_stock', value })
    }
    const { counts } = splitBatch(queue)
    expect(counts).toHaveLength(1)

    const { error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: counts
    })

    expect(error).toBeNull()
    expect(await currentStock(id)).toBe(9)
  })

  it('accumulates correctly across several flushes', async () => {
    // A long count flushes repeatedly. Each batch computes its delta against
    // whatever the previous one left, so the arithmetic has to survive being
    // split at arbitrary points.
    const ids = await seedMany(30, 0)

    for (const [batchIndex, chunk] of [
      ids.slice(0, 10),
      ids.slice(10, 20),
      ids.slice(20)
    ].entries()) {
      const { error } = await org.client.rpc('apply_count', {
        p_organization_id: org.id,
        p_counts: chunk.map((id) => ({ product_id: id, counted_qty: batchIndex + 1 }))
      })
      expect(error).toBeNull()
    }

    expect(await currentStock(ids[0]!)).toBe(1)
    expect(await currentStock(ids[15]!)).toBe(2)
    expect(await currentStock(ids[25]!)).toBe(3)
  })

  it('re-counting the same products writes no further transactions', async () => {
    // Tabbing back over a shelf that has not changed should be free.
    const ids = await seedMany(10, 0)
    const counts = ids.map((id) => ({ product_id: id, counted_qty: 6 }))

    const first = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: counts
    })
    expect((first.data as { adjustments_written: number }).adjustments_written).toBe(10)

    const second = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: counts
    })
    expect((second.data as { adjustments_written: number }).adjustments_written).toBe(0)
  })

  it('updates par levels in parallel without losing any', async () => {
    const ids = await seedMany(30)
    const admin = serviceClient()

    const results = await runWithConcurrency(ids, 4, async (id) => {
      const { error } = await admin.from('products').update({ par_min: 2, par_max: 9 }).eq('id', id)
      if (error) throw new Error(error.message)
      return id
    })

    expect(results.every((r) => r.ok)).toBe(true)

    const { data } = await admin.from('products').select('par_min, par_max').in('id', ids)
    expect(data).toHaveLength(30)
    expect(data!.every((p) => Number(p.par_min) === 2 && Number(p.par_max) === 9)).toBe(true)
  })

  it('leaves par levels alone when only stock is counted', async () => {
    // The two paths are separate writes; a count must not disturb reorder points.
    const [id] = await seedMany(1, 0)
    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: id, counted_qty: 5 }]
    })

    const { data } = await serviceClient()
      .from('products')
      .select('par_min, par_max, current_stock')
      .eq('id', id)
      .single()

    expect(Number(data!.par_min)).toBe(4)
    expect(Number(data!.par_max)).toBe(12)
    expect(Number(data!.current_stock)).toBe(5)
  })

  it('allows clearing a par level to null', async () => {
    // Products imported without reorder points are edited inline, and removing
    // one again is a real action rather than a mistake.
    const [id] = await seedMany(1)
    const admin = serviceClient()

    const { error } = await admin.from('products').update({ par_min: null }).eq('id', id)
    expect(error).toBeNull()

    const { data } = await admin.from('products').select('par_min').eq('id', id).single()
    expect(data!.par_min).toBeNull()
  })

  it('refuses a count from another organization', async () => {
    // Inline editing sends product ids from the browser; RLS is what stops a
    // tampered payload reaching someone else's shelves.
    const other = await createTestOrg('inline-other')
    const [theirs] = await (async () => {
      const admin = serviceClient()
      const { data } = await admin
        .from('products')
        .insert({ organization_id: other.id, name: 'theirs', stock_unit: 'each' })
        .select('id')
      return data!.map((r) => r.id)
    })()

    const { error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: theirs!, counted_qty: 99 }]
    })

    expect(error).not.toBeNull()
    expect(await currentStock(theirs!)).toBe(0)
  })
})
