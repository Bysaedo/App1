import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  serviceClient,
  currentStock,
  ledgerSum,
  type TestOrg
} from './helpers'

/**
 * The invariant the whole product rests on: current_stock is always the sum of
 * the ledger. CLAUDE.md calls it non-negotiable to test, because a cache that
 * silently drifts from its ledger is exactly the corruption this app exists to
 * prevent — and it would be invisible until someone counted the shelf.
 */
describe('stock is the sum of the ledger', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('ledger')
  })

  it('starts at zero with no transactions', async () => {
    const product = await seedProduct(org)
    expect(await currentStock(product.id)).toBe(0)
    expect(await ledgerSum(product.id)).toBe(0)
  })

  it('matches the ledger after a single transaction', async () => {
    const product = await seedProduct(org, { openingStock: 12 })
    expect(await currentStock(product.id)).toBe(12)
    expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
  })

  it('matches after a mixed sequence of receipts, usage and adjustments', async () => {
    const admin = serviceClient()
    const product = await seedProduct(org)

    const movements = [
      { type: 'received' as const, quantity: 24 },
      { type: 'used' as const, quantity: -3.5 },
      { type: 'used' as const, quantity: -0.25 },
      { type: 'adjusted' as const, quantity: -1 },
      { type: 'received' as const, quantity: 6 },
      { type: 'counted' as const, quantity: 0.75 }
    ]

    for (const movement of movements) {
      const { error } = await admin.from('inventory_transactions').insert({
        organization_id: org.id,
        product_id: product.id,
        ...movement
      })
      expect(error).toBeNull()

      // Checked after EVERY insert, not just at the end. A cache that is only
      // right once the dust settles is still wrong while someone is reading it.
      expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
    }

    expect(await currentStock(product.id)).toBe(26)
  })

  it('keeps fractional quantities exact', async () => {
    const admin = serviceClient()
    const product = await seedProduct(org)

    // Thirds are where floating point would drift. numeric columns must not.
    for (const quantity of [0.1, 0.2, 0.3]) {
      await admin.from('inventory_transactions').insert({
        organization_id: org.id,
        product_id: product.id,
        type: 'received',
        quantity
      })
    }

    expect(await currentStock(product.id)).toBe(0.6)
    expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
  })

  it('allows stock to go negative and still agrees with the ledger', async () => {
    const admin = serviceClient()
    const product = await seedProduct(org, { openingStock: 2 })

    // Reachable in real use: a count corrects an earlier over-count.
    await admin.from('inventory_transactions').insert({
      organization_id: org.id,
      product_id: product.id,
      type: 'adjusted',
      quantity: -5
    })

    expect(await currentStock(product.id)).toBe(-3)
    expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
  })

  it('refuses a direct write to current_stock', async () => {
    const product = await seedProduct(org, { openingStock: 10 })
    const admin = serviceClient()

    // Service role bypasses RLS but not the trigger — the invariant holds even
    // for a caller with every privilege.
    const { error } = await admin
      .from('products')
      .update({ current_stock: 999 })
      .eq('id', product.id)

    expect(error).not.toBeNull()
    expect(error!.message).toMatch(/derived from the inventory_transactions ledger/i)
    expect(await currentStock(product.id)).toBe(10)
  })

  it('refuses to edit or delete ledger history', async () => {
    const product = await seedProduct(org, { openingStock: 5 })
    const admin = serviceClient()

    const { data: rows } = await admin
      .from('inventory_transactions')
      .select('id')
      .eq('product_id', product.id)
    const rowId = rows![0]!.id

    const { error: updateError } = await admin
      .from('inventory_transactions')
      .update({ quantity: 500 })
      .eq('id', rowId)
    expect(updateError).not.toBeNull()
    expect(updateError!.message).toMatch(/append-only/i)

    const { error: deleteError } = await admin
      .from('inventory_transactions')
      .delete()
      .eq('id', rowId)
    expect(deleteError).not.toBeNull()
    expect(deleteError!.message).toMatch(/append-only/i)

    expect(await currentStock(product.id)).toBe(5)
  })

  it('stays consistent under concurrent inserts for the same product', async () => {
    const admin = serviceClient()
    const product = await seedProduct(org)

    // The lock-ordering fix from Layer 1 is what makes this pass. Before it,
    // concurrent inserts deadlocked and a third of them were rejected.
    const inserts = Array.from({ length: 20 }, () =>
      admin.from('inventory_transactions').insert({
        organization_id: org.id,
        product_id: product.id,
        type: 'received',
        quantity: 1
      })
    )

    const results = await Promise.all(inserts)
    const failures = results.filter((r) => r.error)
    expect(failures.map((f) => f.error!.message)).toEqual([])

    expect(await currentStock(product.id)).toBe(20)
    expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
  })
})
