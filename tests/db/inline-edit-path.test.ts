import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  serviceClient,
  currentStock,
  ledgerSum,
  type TestOrg
} from './helpers'
import { parseNumericInput, isBlankNumericInput } from '../../app/utils/numericInput'
import { enqueueEdit, splitBatch, type PendingEdit } from '../../app/utils/editQueue'

/**
 * The whole inline-edit path, from what the input hands over to what lands in
 * the ledger.
 *
 * Written after a crash in the first step of that path stopped every edit in
 * the app without a single test noticing. Each stage was covered on its own;
 * nothing joined them up, so nobody checked that what the input actually
 * produces is what the parser actually accepts.
 *
 * The values below are the shapes Vue's v-model really yields for an
 * `<input type="number">` — a number once digits are typed, the empty string
 * once cleared — rather than the strings the parser was written for.
 */
describe('inline edit path, from keystroke to ledger', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('editpath')
  })

  /** What InlineNumberCell.commit() does with a given field value. */
  function commitValue(raw: unknown): { emits: boolean; value: number | null } {
    const parsed = parseNumericInput(raw as never)
    if (parsed === null && !isBlankNumericInput(raw as never)) return { emits: false, value: null }
    return { emits: true, value: parsed }
  }

  it('a single stock correction reaches the ledger', async () => {
    const product = await seedProduct(org, { name: 'single', openingStock: 10 })

    // She clicks the cell and types 7. v-model hands over the number 7.
    const committed = commitValue(7)
    expect(committed.emits).toBe(true)

    let queue: PendingEdit[] = []
    queue = enqueueEdit(queue, {
      productId: product.id,
      field: 'current_stock',
      value: committed.value
    })

    const { counts, rejected } = splitBatch(queue)
    expect(rejected).toEqual([])
    expect(counts).toEqual([{ product_id: product.id, counted_qty: 7 }])

    const { error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: counts
    })
    expect(error).toBeNull()
    expect(await currentStock(product.id)).toBe(7)
    expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
  })

  it('several sequential edits collapse into one batch and all land', async () => {
    // A shelf walk: six products counted one after another, each arriving as a
    // number from the input.
    const products = []
    for (let i = 0; i < 6; i++) {
      products.push(await seedProduct(org, { name: `seq-${i}`, openingStock: 10 }))
    }

    let queue: PendingEdit[] = []
    for (const [index, product] of products.entries()) {
      const committed = commitValue(index + 1)
      expect(committed.emits, `product ${index}`).toBe(true)
      queue = enqueueEdit(queue, {
        productId: product.id,
        field: 'current_stock',
        value: committed.value
      })
    }

    const { counts } = splitBatch(queue)
    expect(counts).toHaveLength(6)

    const { error } = await org.client.rpc('apply_count', {
      p_organization_id: org.id,
      p_counts: counts
    })
    expect(error).toBeNull()

    for (const [index, product] of products.entries()) {
      expect(await currentStock(product.id), product.name).toBe(index + 1)
      expect(await currentStock(product.id)).toBe(await ledgerSum(product.id))
    }
  })

  it('correcting the same cell twice sends only the last number', async () => {
    const product = await seedProduct(org, { name: 'corrected', openingStock: 3 })

    let queue: PendingEdit[] = []
    for (const typed of [7, 8, 9]) {
      queue = enqueueEdit(queue, {
        productId: product.id,
        field: 'current_stock',
        value: commitValue(typed).value
      })
    }

    const { counts } = splitBatch(queue)
    expect(counts).toHaveLength(1)

    await org.client.rpc('apply_count', { p_organization_id: org.id, p_counts: counts })
    expect(await currentStock(product.id)).toBe(9)
  })

  it('filling in a par level that was null reaches the product', async () => {
    // The case that crashed hardest: seeded products have no par levels, so the
    // field starts at null and the very first keystroke threw.
    const product = await seedProduct(org, { name: 'par-fill', par_min: null, par_max: null })

    const min = commitValue(4)
    const max = commitValue(12)
    expect(min.emits && max.emits).toBe(true)

    let queue: PendingEdit[] = []
    queue = enqueueEdit(queue, { productId: product.id, field: 'par_min', value: min.value })
    queue = enqueueEdit(queue, { productId: product.id, field: 'par_max', value: max.value })

    const { parUpdates } = splitBatch(queue)
    expect(parUpdates).toEqual([{ productId: product.id, patch: { par_min: 4, par_max: 12 } }])

    const { error } = await org.client
      .from('products')
      .update(parUpdates[0]!.patch)
      .eq('id', product.id)
    expect(error).toBeNull()

    const { data } = await serviceClient()
      .from('products')
      .select('par_min, par_max')
      .eq('id', product.id)
      .single()
    expect(Number(data!.par_min)).toBe(4)
    expect(Number(data!.par_max)).toBe(12)
  })

  it('clearing a par level removes the reorder point', async () => {
    // Cleared field -> v-model yields "", which must mean "no reorder point"
    // rather than being rejected or read as zero.
    const product = await seedProduct(org, { name: 'par-clear', par_min: 5, par_max: 20 })

    const cleared = commitValue('')
    expect(cleared.emits).toBe(true)
    expect(cleared.value).toBeNull()

    const { parUpdates, rejected } = splitBatch([
      { productId: product.id, field: 'par_min', value: cleared.value }
    ])
    expect(rejected).toEqual([])

    await org.client.from('products').update(parUpdates[0]!.patch).eq('id', product.id)

    const { data } = await serviceClient()
      .from('products')
      .select('par_min')
      .eq('id', product.id)
      .single()
    expect(data!.par_min).toBeNull()
  })

  it('clearing a stock cell is refused rather than counted as zero', async () => {
    const product = await seedProduct(org, { name: 'stock-clear', openingStock: 6 })

    const cleared = commitValue('')
    expect(cleared.value).toBeNull()

    const { counts, rejected } = splitBatch([
      { productId: product.id, field: 'current_stock', value: cleared.value }
    ])
    expect(counts).toEqual([])
    expect(rejected).toHaveLength(1)
    expect(rejected[0]!.reason).toMatch(/enter a number/i)

    // Stock untouched: an empty box is not a claim that the shelf is empty.
    expect(await currentStock(product.id)).toBe(6)
  })

  it('counting a shelf to zero does change stock', async () => {
    // The other half of the same distinction: 0 typed is a real count.
    const product = await seedProduct(org, { name: 'stock-zero', openingStock: 6 })

    const typed = commitValue(0)
    expect(typed.value).toBe(0)

    const { counts, rejected } = splitBatch([
      { productId: product.id, field: 'current_stock', value: typed.value }
    ])
    expect(rejected).toEqual([])

    await org.client.rpc('apply_count', { p_organization_id: org.id, p_counts: counts })
    expect(await currentStock(product.id)).toBe(0)
  })

  it('a typo is put back rather than sent', async () => {
    expect(commitValue('abc').emits).toBe(false)
  })
})
