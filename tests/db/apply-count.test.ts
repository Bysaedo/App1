import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  serviceClient,
  currentStock,
  ledgerSum,
  transactionsFor,
  anonClient,
  type TestOrg
} from './helpers'

describe('apply_count', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('count')
  })

  it('writes the difference, not the counted quantity', async () => {
    // The central correctness property. Books say 10, shelf holds 7, so the
    // ledger gets -3 and stock lands on 7. Writing 7 as the transaction would
    // make it 17 — the single most damaging way to get reconciliation wrong.
    const product = await seedProduct(org, { name: 'drifted down', openingStock: 10 })

    const { data, error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 7 }]
    })

    expect(error).toBeNull()
    expect(data).toMatchObject({ products_counted: 1, adjustments_written: 1 })

    expect(await currentStock(product.id)).toBe(7)

    const counted = (await transactionsFor(product.id)).filter((t) => t.type === 'counted')
    expect(counted).toHaveLength(1)
    expect(Number(counted[0]!.quantity)).toBe(-3)
  })

  it('writes a positive delta when the shelf holds more than the books', async () => {
    const product = await seedProduct(org, { name: 'drifted up', openingStock: 4 })

    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 6.5 }]
    })

    expect(await currentStock(product.id)).toBe(6.5)
    const counted = (await transactionsFor(product.id)).filter((t) => t.type === 'counted')
    expect(Number(counted[0]!.quantity)).toBe(2.5)
  })

  it('records the observation but no transaction when the count matches', async () => {
    const product = await seedProduct(org, { name: 'accurate', openingStock: 8 })

    const { data } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 8 }]
    })

    // "We counted and it was right" is worth keeping; a zero-quantity ledger
    // row is not — it would bury the real corrections.
    expect(data).toMatchObject({ products_counted: 1, adjustments_written: 0 })
    expect((await transactionsFor(product.id)).filter((t) => t.type === 'counted')).toEqual([])

    const { data: counts } = await serviceClient()
      .from('counts')
      .select('counted_qty')
      .eq('product_id', product.id)
    expect(counts).toHaveLength(1)
    expect(Number(counts![0]!.counted_qty)).toBe(8)
  })

  it('counts an empty shelf down to zero', async () => {
    const product = await seedProduct(org, { name: 'gone', openingStock: 5 })

    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 0 }]
    })

    expect(await currentStock(product.id)).toBe(0)
  })

  it('corrects stock that had gone negative', async () => {
    const product = await seedProduct(org, { name: 'was negative', openingStock: -3 })

    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 2 }]
    })

    expect(await currentStock(product.id)).toBe(2)
    const counted = (await transactionsFor(product.id)).filter((t) => t.type === 'counted')
    expect(Number(counted[0]!.quantity)).toBe(5)
  })

  it('applies a whole count sheet at once', async () => {
    const local = await createTestOrg('count-sheet')
    const a = await seedProduct(local, { name: 'a', openingStock: 10 })
    const b = await seedProduct(local, { name: 'b', openingStock: 5 })
    const c = await seedProduct(local, { name: 'c', openingStock: 2 })

    const { data } = await local.client.rpc('apply_count', {
      p_organization_id: local.id,
      p_counts: [
        { product_id: a.id, counted_qty: 9 },
        { product_id: b.id, counted_qty: 5 }, // no drift
        { product_id: c.id, counted_qty: 4 }
      ]
    })

    expect(data).toMatchObject({ products_counted: 3, adjustments_written: 2 })
    expect(await currentStock(a.id)).toBe(9)
    expect(await currentStock(b.id)).toBe(5)
    expect(await currentStock(c.id)).toBe(4)
  })

  it('leaves the ledger and the cache in agreement', async () => {
    const product = await seedProduct(org, { name: 'consistency', openingStock: 13 })

    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 11.25 }]
    })

    expect(await currentStock(product.id)).toBe(11.25)
    expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
  })

  it('stores the supplied counted_at', async () => {
    const product = await seedProduct(org, { name: 'backdated', openingStock: 3 })
    const when = new Date('2026-01-15T10:30:00.000Z')

    await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: [{ product_id: product.id, counted_qty: 1 }],
      p_counted_at: when.toISOString()
    })

    const { data } = await serviceClient()
      .from('counts')
      .select('counted_at')
      .eq('product_id', product.id)
      .single()
    expect(new Date(data!.counted_at).toISOString()).toBe(when.toISOString())
  })

  describe('atomicity', () => {
    it('rolls back the whole sheet when one entry is invalid', async () => {
      const local = await createTestOrg('count-rollback')
      const products = await Promise.all([
        seedProduct(local, { name: 'ra', openingStock: 10 }),
        seedProduct(local, { name: 'rb', openingStock: 10 }),
        seedProduct(local, { name: 'rc', openingStock: 10 })
      ])
      const sorted = [...products].sort((a, b) => a.id.localeCompare(b.id))
      const doomed = sorted.at(-1)!

      // Processed in product_id order, so the negative lands last — after the
      // earlier two have already been counted and adjusted.
      const { error } = await local.client.rpc('apply_count', {
        p_organization_id: local.id,
        p_counts: sorted.map((p) => ({
          product_id: p.id,
          counted_qty: p.id === doomed.id ? -1 : 4
        }))
      })

      expect(error).not.toBeNull()
      expect(error!.message).toMatch(/negative/i)

      for (const product of sorted) {
        expect(await currentStock(product.id), `stock for ${product.name}`).toBe(10)
      }

      const { count } = await serviceClient()
        .from('counts')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', local.id)
      expect(count).toBe(0)
    })
  })

  describe('validation', () => {
    it('rejects a duplicated product', async () => {
      const product = await seedProduct(org, { openingStock: 5 })
      const { error } = await org.client.rpc('apply_count', {
        p_organization_id: org.id,
        p_counts: [
          { product_id: product.id, counted_qty: 3 },
          { product_id: product.id, counted_qty: 4 }
        ]
      })
      expect(error!.message).toMatch(/more than once/i)
    })

    it('rejects a missing counted_qty', async () => {
      const product = await seedProduct(org)
      const { error } = await org.client.rpc('apply_count', {
        p_organization_id: org.id,
        p_counts: [{ product_id: product.id }]
      })
      expect(error!.message).toMatch(/missing counted_qty/i)
    })

    it('rejects a product from another organization', async () => {
      const other = await createTestOrg('count-foreign')
      const theirs = await seedProduct(other, { openingStock: 10 })

      const { error } = await org.client.rpc('apply_count', {
        p_organization_id: org.id,
        p_counts: [{ product_id: theirs.id, counted_qty: 1 }]
      })

      expect(error).not.toBeNull()
      expect(await currentStock(theirs.id)).toBe(10)
    })

    it('rejects a payload that is not an array', async () => {
      const { error } = await org.client.rpc('apply_count', {
        p_organization_id: org.id,
        p_counts: { product_id: 'x', counted_qty: 1 }
      })
      expect(error!.message).toMatch(/must be a JSON array/i)
    })
  })

  describe('RLS', () => {
    it('cannot count into another organization', async () => {
      const other = await createTestOrg('count-other')
      const theirs = await seedProduct(other, { name: 'theirs', openingStock: 10 })

      // Naming their organization explicitly still fails: RLS hides their
      // products, so the join matches nothing.
      const { error } = await org.client.rpc('apply_count', {
        p_organization_id: other.id,
        p_counts: [{ product_id: theirs.id, counted_qty: 99 }]
      })

      expect(error).not.toBeNull()
      expect(await currentStock(theirs.id)).toBe(10)
    })

    it('rejects a signed-out caller', async () => {
      const product = await seedProduct(org, { openingStock: 4 })
      const { error } = await anonClient().rpc('apply_count', {
        p_organization_id: org.id,
        p_counts: [{ product_id: product.id, counted_qty: 99 }]
      })
      expect(error).not.toBeNull()
      expect(await currentStock(product.id)).toBe(4)
    })
  })
})
