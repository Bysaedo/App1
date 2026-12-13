import { describe, it, expect, beforeAll } from 'vitest'
import { createTestOrg, seedProduct, seedSupplier, anonClient, type TestOrg } from './helpers'
import { suggestedOrderQuantity, type ProductStockFields } from '../../app/utils/stock'

/**
 * generate_suggested_order — the maths that decides what the venue buys.
 *
 * The same rule exists twice: in SQL here, and in app/utils/stock.ts for the
 * client. Two implementations of one rule drift, so the last block in this file
 * asserts they agree on every case rather than trusting them to stay in step.
 */
describe('generate_suggested_order', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('suggest')
  })

  async function suggestions(client = org.client) {
    const { data, error } = await client.rpc('generate_suggested_order', {
      p_organization_id: org.id
    })
    if (error) throw new Error(error.message)
    return data ?? []
  }

  it('suggests nothing when everything is above par', async () => {
    await seedProduct(org, { name: 'well stocked', par_min: 4, par_max: 12, openingStock: 10 })
    const rows = await suggestions()
    expect(rows.find((r) => r.product_name === 'well stocked')).toBeUndefined()
  })

  it('triggers at exactly par_min', async () => {
    // The boundary case: par_min is the level at which you reorder, not the
    // level you may fall beneath first.
    const product = await seedProduct(org, {
      name: 'exactly at par',
      par_min: 4,
      par_max: 12,
      openingStock: 4
    })

    const row = (await suggestions()).find((r) => r.product_id === product.id)
    expect(row).toBeDefined()
    expect(Number(row!.suggested_qty)).toBe(8)
  })

  it('does not trigger a hair above par_min', async () => {
    const product = await seedProduct(org, {
      name: 'just above par',
      par_min: 4,
      par_max: 12,
      openingStock: 4.5
    })
    expect((await suggestions()).find((r) => r.product_id === product.id)).toBeUndefined()
  })

  it('orders the full par_max from zero stock', async () => {
    const product = await seedProduct(org, { name: 'empty', par_min: 4, par_max: 12 })
    const row = (await suggestions()).find((r) => r.product_id === product.id)
    expect(Number(row!.suggested_qty)).toBe(12)
  })

  it('covers the shortfall when stock has gone negative', async () => {
    const product = await seedProduct(org, {
      name: 'negative',
      par_min: 4,
      par_max: 12,
      openingStock: -2
    })
    const row = (await suggestions()).find((r) => r.product_id === product.id)
    expect(Number(row!.suggested_qty)).toBe(14)
  })

  it('skips products above par_max', async () => {
    const product = await seedProduct(org, {
      name: 'overstocked',
      par_min: 4,
      par_max: 12,
      openingStock: 20
    })
    expect((await suggestions()).find((r) => r.product_id === product.id)).toBeUndefined()
  })

  it('skips products missing either par value', async () => {
    // Half-configured products are skipped, not guessed at. Without par_min
    // there is no reorder point; without par_max there is no target.
    const noMin = await seedProduct(org, { name: 'no min', par_min: null, par_max: 12 })
    const noMax = await seedProduct(org, { name: 'no max', par_min: 4, par_max: null })
    const neither = await seedProduct(org, { name: 'neither', par_min: null, par_max: null })

    const ids = (await suggestions()).map((r) => r.product_id)
    expect(ids).not.toContain(noMin.id)
    expect(ids).not.toContain(noMax.id)
    expect(ids).not.toContain(neither.id)
  })

  it('skips a product already at target when par_min equals par_max', async () => {
    // Due by the "at or below" rule, but the shortfall is zero, so there is
    // nothing to order.
    const product = await seedProduct(org, {
      name: 'at target',
      par_min: 5,
      par_max: 5,
      openingStock: 5
    })
    expect((await suggestions()).find((r) => r.product_id === product.id)).toBeUndefined()
  })

  it('returns an exact fractional shortfall', async () => {
    const product = await seedProduct(org, {
      name: 'fractional',
      par_min: 4,
      par_max: 12,
      openingStock: 1.5
    })
    const row = (await suggestions()).find((r) => r.product_id === product.id)
    expect(Number(row!.suggested_qty)).toBe(10.5)
  })

  it('includes products with no supplier assigned', async () => {
    // They still need ordering; the user just has not said who from. Dropping
    // them would silently shrink the order.
    const product = await seedProduct(org, {
      name: 'unassigned',
      par_min: 4,
      par_max: 12,
      openingStock: 0
    })
    const row = (await suggestions()).find((r) => r.product_id === product.id)
    expect(row).toBeDefined()
    expect(row!.supplier_id).toBeNull()
  })

  it('groups by supplier, with unassigned products last', async () => {
    const local = await createTestOrg('suggest-group')
    const alpha = await seedSupplier(local, 'Alpha Drinks')
    const zulu = await seedSupplier(local, 'Zulu Foods')

    await seedProduct(local, { name: 'z-item', par_min: 1, par_max: 5, supplier_id: zulu.id })
    await seedProduct(local, { name: 'a-item', par_min: 1, par_max: 5, supplier_id: alpha.id })
    await seedProduct(local, { name: 'orphan', par_min: 1, par_max: 5 })

    const { data } = await local.client.rpc('generate_suggested_order', {
      p_organization_id: local.id
    })

    expect((data ?? []).map((r) => r.supplier_name)).toEqual([
      'Alpha Drinks',
      'Zulu Foods',
      null // unassigned sorts last
    ])
  })

  it('creates nothing — it only suggests', async () => {
    // CLAUDE.md's second tenet, enforced structurally: the function is STABLE,
    // so Postgres will not let it write. Confirmed by observation too.
    const local = await createTestOrg('suggest-readonly')
    await seedProduct(local, { par_min: 4, par_max: 12 })

    await local.client.rpc('generate_suggested_order', { p_organization_id: local.id })

    const { count: orderCount } = await local.client
      .from('purchase_orders')
      .select('*', { count: 'exact', head: true })
    const { count: lineCount } = await local.client
      .from('purchase_order_lines')
      .select('*', { count: 'exact', head: true })

    expect(orderCount).toBe(0)
    expect(lineCount).toBe(0)
  })

  describe('RLS', () => {
    it('returns nothing for another organization', async () => {
      const other = await createTestOrg('suggest-other')
      await seedProduct(other, { name: 'their stock', par_min: 4, par_max: 12 })

      // org's user asking for other's data: RLS filters it to nothing.
      const { data } = await org.client.rpc('generate_suggested_order', {
        p_organization_id: other.id
      })
      expect(data ?? []).toEqual([])
    })

    it('never leaks another organization into a legitimate call', async () => {
      const other = await createTestOrg('suggest-leak')
      const theirs = await seedProduct(other, { name: 'theirs', par_min: 4, par_max: 12 })

      const ids = (await suggestions()).map((r) => r.product_id)
      expect(ids).not.toContain(theirs.id)
    })

    it('refuses a signed-out caller outright', async () => {
      // Once RLS alone kept this to an empty result; since
      // 20261211063444_revoke_function_execute_from_public.sql a signed-out
      // caller may not run the function at all.
      const { data, error } = await anonClient().rpc('generate_suggested_order', {
        p_organization_id: org.id
      })
      expect(error?.code).toBe('42501')
      expect(data ?? []).toEqual([])
    })
  })

  describe('parity with the client-side calculation', () => {
    it('agrees with suggestedOrderQuantity on every case', async () => {
      // Guards the one real risk of implementing a rule twice. If either side
      // is edited without the other, this goes red.
      const local = await createTestOrg('suggest-parity')

      const cases: Array<{ label: string } & ProductStockFields> = [
        { label: 'at par', current_stock: 4, par_min: 4, par_max: 12 },
        { label: 'below par', current_stock: 1, par_min: 4, par_max: 12 },
        { label: 'zero', current_stock: 0, par_min: 4, par_max: 12 },
        { label: 'above par', current_stock: 5, par_min: 4, par_max: 12 },
        { label: 'above max', current_stock: 20, par_min: 4, par_max: 12 },
        { label: 'negative', current_stock: -2, par_min: 4, par_max: 12 },
        { label: 'fractional', current_stock: 1.5, par_min: 4, par_max: 12 },
        { label: 'no min', current_stock: 0, par_min: null, par_max: 12 },
        { label: 'no max', current_stock: 0, par_min: 4, par_max: null },
        { label: 'no pars', current_stock: 0, par_min: null, par_max: null },
        { label: 'min equals max at target', current_stock: 5, par_min: 5, par_max: 5 },
        { label: 'min equals max below', current_stock: 3, par_min: 5, par_max: 5 }
      ]

      const seeded = new Map<string, (typeof cases)[number]>()
      for (const testCase of cases) {
        const product = await seedProduct(local, {
          name: testCase.label,
          par_min: testCase.par_min,
          par_max: testCase.par_max,
          openingStock: testCase.current_stock
        })
        seeded.set(product.id, testCase)
      }

      const { data } = await local.client.rpc('generate_suggested_order', {
        p_organization_id: local.id
      })
      const fromSql = new Map((data ?? []).map((r) => [r.product_id, Number(r.suggested_qty)]))

      for (const [productId, testCase] of seeded) {
        const expected = suggestedOrderQuantity(testCase)
        // A zero suggestion means the SQL omits the row entirely.
        const actual = fromSql.get(productId) ?? 0
        expect(actual, `case "${testCase.label}"`).toBe(expected)
      }
    })
  })
})
