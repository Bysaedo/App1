import { describe, it, expect, beforeAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  seedSupplier,
  seedOrder,
  serviceClient,
  currentStock,
  ledgerSum,
  type Client,
  type TestOrg
} from './helpers'
import { TEST_GUEST, resetDemo, signInAsGuest, rowsOf, fingerprint, DEMO_ORG_ID } from './demo'
import { resetDemoKitchen } from '../../scripts/demoSeed.ts'
import { DEMO_DATA } from '../../scripts/lib/demoData.ts'
import { DEMO_ORG_NAME } from '../../app/utils/demo'

/**
 * The demo reset against a real database.
 *
 * The planner's decisions are unit-tested; this proves they land. A visitor
 * makes a mess through the same API and policies the app uses, the reset runs,
 * and Demo Kitchen must match its starting state, with the ledger only ever
 * having grown, the guest able to sign in again, and the venue next door
 * exactly as it was.
 */

const { products, orders, suppliers, categories } = DEMO_DATA
const product = (key: string) => products.find((p) => p.key === key)!
const order = (key: string) => orders.find((o) => o.key === key)!
const placed = order('copper-kettle-open')
const pastOrder = order('hearthstone-1-week')

const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort()

async function ledgerIds(): Promise<string[]> {
  const rows = (await rowsOf('inventory_transactions', DEMO_ORG_ID)) as Array<{ id: string }>
  return ids(rows)
}

/** A venue with data of every kind, to prove the reset never reaches it. */
async function buildVenue(): Promise<TestOrg> {
  const venue = await createTestOrg('venue')
  const supplier = await seedSupplier(venue, 'Venue supplier')
  const gin = await seedProduct(venue, {
    name: 'Venue gin',
    supplier_id: supplier.id,
    par_min: 2,
    par_max: 6,
    openingStock: 3
  })
  await seedOrder(venue, supplier.id, [{ product_id: gin.id, ordered_qty: 3 }])
  return venue
}

describe('demo reset', () => {
  let venue: TestOrg
  let venueBefore: string

  beforeAll(async () => {
    venue = await buildVenue()
    venueBefore = await fingerprint(venue.id)
    await resetDemo()
  })

  it('creates Demo Kitchen with its starting data', async () => {
    const [org] = await rowsOf('organizations', DEMO_ORG_ID)
    expect(org).toMatchObject({ id: DEMO_ORG_ID, name: DEMO_ORG_NAME })

    expect(ids(await rowsOf('categories', DEMO_ORG_ID))).toEqual(ids(categories))
    expect(ids(await rowsOf('suppliers', DEMO_ORG_ID))).toEqual(ids(suppliers))
    expect(ids(await rowsOf('purchase_orders', DEMO_ORG_ID))).toEqual(ids(orders))
    await expectProductsReset()

    for (const p of products) {
      expect(await currentStock(p.id), p.name).toBe(p.targetStock)
      expect(await ledgerSum(p.id), p.name).toBe(p.targetStock)
    }
  })

  it('makes the guest a member of Demo Kitchen only', async () => {
    const guest = await signInAsGuest()
    const { data } = await guest.from('organizations').select('id')
    expect(data).toEqual([{ id: DEMO_ORG_ID }])
  })

  it('writes nothing the second time', async () => {
    const before = await ledgerIds()
    const result = await resetDemo()
    expect(result.ledgerRowsWritten).toBe(0)
    expect(await ledgerIds()).toEqual(before)
  })

  describe('after a visitor makes a mess', () => {
    let guest: Client
    let ledgerBefore: string[]
    const visitor: Record<string, string> = {}

    beforeAll(async () => {
      guest = await signInAsGuest()
      const org = DEMO_ORG_ID

      // Rename a product.
      await expectOk(
        guest.from('products').update({ name: 'Mystery vodka' }).eq('id', product('house-vodka').id)
      )

      // Add a supplier and a category, a product under both, and give it stock.
      visitor.supplier = (
        await expectOk(
          guest
            .from('suppliers')
            .insert({ organization_id: org, name: 'Visitor supplier' })
            .select('id')
            .single()
        )
      ).id
      visitor.category = (
        await expectOk(
          guest
            .from('categories')
            .insert({ organization_id: org, name: 'Visitor shelf' })
            .select('id')
            .single()
        )
      ).id
      visitor.stocked = (
        await expectOk(
          guest
            .from('products')
            .insert({
              organization_id: org,
              name: 'Visitor stocked product',
              stock_unit: 'each',
              supplier_id: visitor.supplier,
              category_id: visitor.category
            })
            .select('id')
            .single()
        )
      ).id
      await expectOk(
        guest.rpc('apply_count', {
          p_organization_id: org,
          p_counts: [{ product_id: visitor.stocked, counted_qty: 5 }] as never
        })
      )

      // Move a demo product to the visitor's supplier.
      await expectOk(
        guest
          .from('products')
          .update({ supplier_id: visitor.supplier })
          .eq('id', product('house-red').id)
      )

      // Add a product only to the open demo order.
      visitor.onOrder = (
        await expectOk(
          guest
            .from('products')
            .insert({
              organization_id: org,
              name: 'Visitor order-only product',
              stock_unit: 'each'
            })
            .select('id')
            .single()
        )
      ).id
      await expectOk(
        guest.from('purchase_order_lines').insert({
          organization_id: org,
          purchase_order_id: placed.id,
          product_id: visitor.onOrder,
          ordered_qty: 2
        })
      )

      // Receive the open order, every line of it. The visitor's line arrives
      // short, at zero: confirm_delivery writes no ledger row for it, so that
      // product's only reference stays the order line. (Had any of it arrived,
      // it would have ledger history and the reset would rightly keep it.)
      const { data: lines } = await guest
        .from('purchase_order_lines')
        .select('id, product_id')
        .eq('purchase_order_id', placed.id)
      await expectOk(
        guest.rpc('confirm_delivery', {
          p_purchase_order_id: placed.id,
          p_lines: (lines ?? []).map((l) => ({
            line_id: l.id,
            received_qty: l.product_id === visitor.onOrder ? 0 : 4
          })) as never
        })
      )

      // Delete a past order.
      await expectOk(guest.from('purchase_orders').delete().eq('id', pastOrder.id))

      // Lock everyone else out: change the guest's password, and (as an admin
      // would see it after an email change) its email.
      await expectOk(guest.auth.updateUser({ password: 'locked-out-pass' }))
      const { data: me } = await guest.auth.getUser()
      await expectOk(
        serviceClient().auth.admin.updateUserById(me.user!.id, {
          email: 'someone-else@test.local',
          email_confirm: true
        })
      )

      ledgerBefore = await ledgerIds()
    })

    it('shows the mess is real before the reset', async () => {
      await expect(signInAsGuest()).rejects.toThrow()
      expect(ids(await rowsOf('purchase_orders', DEMO_ORG_ID))).not.toContain(pastOrder.id)
      expect(await currentStock(visitor.stocked!)).toBe(5)
    })

    it('changes nothing on a dry run', async () => {
      const before = await fingerprint(DEMO_ORG_ID)
      const result = await resetDemoKitchen(serviceClient(), {
        apply: false,
        create: false,
        guest: TEST_GUEST
      })
      expect(result.applied).toBe(false)
      expect(result.plan.stockChanges.length).toBeGreaterThan(0)
      expect(await fingerprint(DEMO_ORG_ID)).toBe(before)
    })

    describe('then the reset runs', () => {
      beforeAll(async () => {
        await resetDemo()
      })

      it('lets the guest sign in with the published login again', async () => {
        await expect(signInAsGuest()).resolves.toBeDefined()
      })

      it('restores the demo rows and removes the visitor’s', async () => {
        expect(ids(await rowsOf('suppliers', DEMO_ORG_ID))).toEqual(ids(suppliers))
        expect(ids(await rowsOf('categories', DEMO_ORG_ID))).toEqual(ids(categories))
        expect(ids(await rowsOf('purchase_orders', DEMO_ORG_ID))).toEqual(ids(orders))
        expect(ids(await rowsOf('purchase_order_lines', DEMO_ORG_ID))).toEqual(
          ids(orders.flatMap((o) => o.lines))
        )

        const byId = await expectProductsReset()

        expect(byId.get(product('house-vodka').id)!.name).toBe('House vodka')
        expect(byId.get(product('house-red').id)!.supplier_id).toBe(product('house-red').supplierId)

        // Only on an order line: gone.
        expect(byId.has(visitor.onOrder!)).toBe(false)

        // Has ledger history: kept (and so detached at zero, checked above).
        expect(byId.has(visitor.stocked!)).toBe(true)
        expect(await ledgerSum(visitor.stocked!)).toBe(0)
      })

      it('puts orders back as they were', async () => {
        const orderRows = (await rowsOf('purchase_orders', DEMO_ORG_ID)) as Array<{
          id: string
          status: string
        }>
        for (const o of orders) {
          expect(orderRows.find((r) => r.id === o.id)!.status, o.key).toBe(o.status)
        }

        const lineRows = (await rowsOf('purchase_order_lines', DEMO_ORG_ID)) as Array<{
          id: string
          received_qty: number | null
          ordered_qty: number | null
        }>
        for (const line of orders.flatMap((o) => o.lines)) {
          const row = lineRows.find((r) => r.id === line.id)!
          expect(row.received_qty, line.key).toBe(line.receivedQty)
          expect(row.ordered_qty, line.key).toBe(line.orderedQty)
        }
      })

      it('brings every demo product back to its starting stock through the ledger', async () => {
        for (const p of products) {
          expect(await currentStock(p.id), p.name).toBe(p.targetStock)
          expect(await ledgerSum(p.id), p.name).toBe(p.targetStock)
        }
      })

      it('only ever adds to the ledger', async () => {
        const after = await ledgerIds()
        for (const id of ledgerBefore) expect(after).toContain(id)
        expect(after.length).toBeGreaterThan(ledgerBefore.length)
      })

      it('does not write the deleted order’s delivery history twice', async () => {
        const { data } = await serviceClient()
          .from('inventory_transactions')
          .select('id')
          .eq('source', `purchase_order:${pastOrder.id}`)
        const delivered = pastOrder.lines.filter((l) => l.receivedQty! > 0)
        expect(data).toHaveLength(delivered.length)
      })

      it('leaves the venue exactly as it was', async () => {
        expect(await fingerprint(venue.id)).toBe(venueBefore)
      })

      it('writes nothing when run again', async () => {
        const before = await ledgerIds()
        expect((await resetDemo()).ledgerRowsWritten).toBe(0)
        expect(await ledgerIds()).toEqual(before)
      })
    })
  })

  describe('refuses to run on anything but Demo Kitchen', () => {
    it('refuses when Demo Kitchen has a member besides the guest, and writes nothing', async () => {
      const admin = serviceClient()
      await expectOk(
        admin.from('memberships').insert({ user_id: venue.userId, organization_id: DEMO_ORG_ID })
      )
      try {
        const before = await fingerprint(DEMO_ORG_ID)
        await expect(resetDemo()).rejects.toThrow(/2 members/)
        expect(await fingerprint(DEMO_ORG_ID)).toBe(before)
      } finally {
        await expectOk(
          admin
            .from('memberships')
            .delete()
            .eq('user_id', venue.userId)
            .eq('organization_id', DEMO_ORG_ID)
        )
      }
    })

    it('refuses when the demo id carries another name', async () => {
      const admin = serviceClient()
      await expectOk(admin.from('organizations').update({ name: venue.name }).eq('id', DEMO_ORG_ID))
      try {
        await expect(resetDemo()).rejects.toThrow(/named/)
      } finally {
        await expectOk(
          admin.from('organizations').update({ name: DEMO_ORG_NAME }).eq('id', DEMO_ORG_ID)
        )
      }
    })

    it('refuses when the guest also belongs to the venue', async () => {
      const admin = serviceClient()
      const guest = await signInAsGuest()
      const { data: me } = await guest.auth.getUser()
      await expectOk(
        admin.from('memberships').insert({ user_id: me.user!.id, organization_id: venue.id })
      )
      try {
        await expect(resetDemo()).rejects.toThrow(/also a member/)
      } finally {
        await expectOk(
          admin
            .from('memberships')
            .delete()
            .eq('user_id', me.user!.id)
            .eq('organization_id', venue.id)
        )
      }
    })

    it('left the venue alone throughout', async () => {
      expect(await fingerprint(venue.id)).toBe(venueBefore)
    })
  })
})

interface ProductRow {
  id: string
  name: string
  supplier_id: string | null
  category_id: string | null
  par_min: number | null
  par_max: number | null
  current_stock: number
}

/**
 * What must hold for Demo Kitchen's products after any reset, however many
 * runs came before.
 *
 * Demo Kitchen has a fixed id, so every test run shares it, and a visitor's
 * product with ledger history is kept by design (the ledger is append-only).
 * Earlier runs therefore leave kept products behind. Instead of expecting
 * exactly the demo set, this checks that every demo product is present and
 * that everything else is a kept product: detached and at zero.
 */
async function expectProductsReset(): Promise<Map<string, ProductRow>> {
  const rows = (await rowsOf('products', DEMO_ORG_ID)) as ProductRow[]
  const byId = new Map(rows.map((r) => [r.id, r]))
  const demoIds = new Set(products.map((p) => p.id))

  for (const p of products) expect(byId.has(p.id), p.name).toBe(true)
  for (const row of rows.filter((r) => !demoIds.has(r.id))) {
    expect(row, row.name).toMatchObject({
      supplier_id: null,
      category_id: null,
      par_min: null,
      par_max: null,
      current_stock: 0
    })
  }
  return byId
}

/** Awaits a Supabase call and fails the test with its message if it errored. */
async function expectOk<R extends { data: unknown; error: { message: string } | null }>(
  call: PromiseLike<R>
): Promise<NonNullable<R['data']>> {
  const { data, error } = await call
  if (error) throw new Error(error.message)
  return data as NonNullable<R['data']>
}
