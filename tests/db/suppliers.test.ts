import { describe, it, expect, beforeAll } from 'vitest'
import { createTestOrg, seedSupplier, seedProduct, serviceClient, type TestOrg } from './helpers'

/**
 * Removing a supplier, against the real database.
 *
 * The interesting behaviour here is not in any function — it is the foreign
 * key. products.supplier_id is ON DELETE RESTRICT, so the screen's whole delete
 * flow is built around a refusal it does not control, and a migration that
 * relaxed that constraint would silently turn "you must move these products
 * first" into "your products lost their supplier and nobody said so".
 */
describe('removing a supplier', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('supplierdel')
  })

  it('refuses while products still point at it', async () => {
    const supplier = await seedSupplier(org, 'Greco')
    await seedProduct(org, { name: 'Lager', supplier_id: supplier.id })

    const { error } = await org.client.from('suppliers').delete().eq('id', supplier.id)
    expect(error).not.toBeNull()

    // Still there, and the product still knows who supplies it.
    const { data: still } = await org.client.from('suppliers').select('id').eq('id', supplier.id)
    expect(still).toHaveLength(1)
  })

  it('succeeds once the products have been moved', async () => {
    const from = await seedSupplier(org, 'Old depot')
    const to = await seedSupplier(org, 'New depot')
    const a = await seedProduct(org, { name: 'Cola', supplier_id: from.id })
    const b = await seedProduct(org, { name: 'Lemonade', supplier_id: from.id })

    const { data: moved, error: moveError } = await org.client
      .from('products')
      .update({ supplier_id: to.id })
      .eq('supplier_id', from.id)
      .select('id')
    expect(moveError).toBeNull()
    expect(moved).toHaveLength(2)

    const { error: deleteError } = await org.client.from('suppliers').delete().eq('id', from.id)
    expect(deleteError).toBeNull()

    const { data: products } = await org.client
      .from('products')
      .select('id, supplier_id')
      .in('id', [a.id, b.id])
    expect(products!.every((product) => product.supplier_id === to.id)).toBe(true)
  })

  it('deletes cleanly when nothing points at it', async () => {
    // A supplier kept on the books and never used is the easy case, and it must
    // not be made to feel like the hard one.
    const unused = await seedSupplier(org, 'Never used')
    const { error } = await org.client.from('suppliers').delete().eq('id', unused.id)
    expect(error).toBeNull()
  })
})

describe('the order note', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('suppliernote')
  })

  it('stores an arrangement that fits no enum', async () => {
    // The reason the column is free text: "every other Tuesday" and "whenever
    // he's passing" are real answers a weekday field would have rejected.
    const { data, error } = await org.client
      .from('suppliers')
      .insert({
        organization_id: org.id,
        name: 'The limes guy',
        order_method: 'rep',
        order_note: 'Stops by Thursdays, or every other Tuesday if the course is busy'
      })
      .select('order_method, order_note')
      .single()

    expect(error).toBeNull()
    expect(data!.order_note).toContain('every other Tuesday')
  })

  it('accepts a supplier with nothing but a name', async () => {
    // CLAUDE.md's first tenet, enforced at the lowest level: no contact, no
    // method, no note, and the row is still valid.
    const { error } = await org.client
      .from('suppliers')
      .insert({ organization_id: org.id, name: 'Market — limes guy' })
    expect(error).toBeNull()
  })

  it('still refuses an order method the app does not know', async () => {
    // The CHECK constraint is what lets describeOrderMethod trust its input.
    const { error } = await org.client
      .from('suppliers')
      .insert({ organization_id: org.id, name: 'Portal Co', order_method: 'portal' })
    expect(error).not.toBeNull()
  })
})

describe('isolation', () => {
  it("keeps one organization out of another's suppliers", async () => {
    const mine = await createTestOrg('supplier-mine')
    const theirs = await createTestOrg('supplier-theirs')
    const supplier = await seedSupplier(theirs, 'Their depot')

    const { data: visible } = await mine.client.from('suppliers').select('id').eq('id', supplier.id)
    expect(visible).toEqual([])

    await mine.client.from('suppliers').update({ name: 'Hijacked' }).eq('id', supplier.id)
    await mine.client.from('suppliers').delete().eq('id', supplier.id)

    // RLS filters rather than errors, so the proof is that the row is untouched.
    const { data: after } = await serviceClient()
      .from('suppliers')
      .select('name')
      .eq('id', supplier.id)
      .single()
    expect(after!.name).toBe('Their depot')
  })
})

describe('unblocking the ordering loop', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('supplierassign')
  })

  it('assigns many products in one statement', async () => {
    // What the screen's bulk assign issues. Most of a shelf comes from one
    // place, and 271 unassigned products is not a number anyone works through
    // one request at a time.
    const supplier = await seedSupplier(org, 'Greco')
    const products = await Promise.all([
      seedProduct(org, { name: 'Lager' }),
      seedProduct(org, { name: 'Stout' }),
      seedProduct(org, { name: 'Cider' })
    ])

    const { data: updated, error } = await org.client
      .from('products')
      .update({ supplier_id: supplier.id })
      .in(
        'id',
        products.map((product) => product.id)
      )
      .select('id')

    expect(error).toBeNull()
    expect(updated).toHaveLength(3)
  })

  it('lets a stranded product into a suggested order once it has a supplier', async () => {
    // The whole reason this screen exists. generate_suggested_order groups by
    // vendor, so a product with none has no group to sit in — it can be as low
    // as it likes and never appear in an order. Assigning one is what closes
    // the loop, and this proves the two halves actually meet.
    const stranded = await seedProduct(org, {
      name: 'Stranded tonic',
      par_min: 10,
      par_max: 20,
      openingStock: 2
    })

    const before = await org.client.rpc('generate_suggested_order', {
      p_organization_id: org.id
    })
    const beforeLine = before.data!.find((row) => row.product_id === stranded.id)
    expect(beforeLine).toBeDefined()
    expect(beforeLine!.supplier_id).toBeNull()

    const supplier = await seedSupplier(org, 'Tonic depot')
    await org.client.from('products').update({ supplier_id: supplier.id }).eq('id', stranded.id)

    const after = await org.client.rpc('generate_suggested_order', {
      p_organization_id: org.id
    })
    const afterLine = after.data!.find((row) => row.product_id === stranded.id)
    expect(afterLine!.supplier_id).toBe(supplier.id)
    expect(afterLine!.supplier_name).toBe('Tonic depot')
  })
})
