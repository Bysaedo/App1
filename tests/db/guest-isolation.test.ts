import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  createTestOrg,
  seedProduct,
  seedSupplier,
  seedOrder,
  serviceClient,
  anonClient,
  SUPABASE_URL,
  SERVICE_KEY,
  type Client,
  type TestOrg
} from './helpers'
import { resetDemo, signInAsGuest, fingerprint, rowsOf, DEMO_ORG_ID } from './demo'
import { DEMO_DATA } from '../../scripts/lib/demoData.ts'

/**
 * The guest cannot see or change any other organization's data.
 *
 * The guest's login is public: anyone can sign in as the guest and call the
 * API directly, with no app in the way. So this test does what such a person
 * would. It signs in as the guest with the publishable key and goes after a
 * venue organization's rows in every table and through every RPC, then checks
 * with the secret key that the venue is exactly as it was.
 *
 * COVERAGE IS CHECKED AGAINST THE LIVE API, NOT A LIST. The first test reads
 * the REST API's own description of everything it serves and fails if a table,
 * view or function appears that this file does not attack. A new table or RPC
 * cannot ship untested by being forgotten here.
 *
 * Must keep passing whenever a policy, table or function changes
 * (CLAUDE.md, Guest demo).
 */

/** Every table the API serves, and the column that says who owns a row. */
const TABLES = {
  organizations: 'id',
  memberships: 'organization_id',
  categories: 'organization_id',
  suppliers: 'organization_id',
  products: 'organization_id',
  inventory_transactions: 'organization_id',
  purchase_orders: 'organization_id',
  purchase_order_lines: 'organization_id',
  counts: 'organization_id'
} as const
type Table = keyof typeof TABLES

/** Every function the API serves. Each is attacked in the RPC section below. */
const RPCS = [
  'apply_count',
  'confirm_delivery',
  'generate_suggested_order',
  'recalculate_all_stock',
  'user_organization_ids'
]

/** One venue row per table: the targets. */
type VenueIds = Record<Table, string> & { productB: string; orderLine: string }

let venue: TestOrg
let venueIds: VenueIds
let venueBefore: string
let guest: Client
let guestUserId: string

async function buildVenue(): Promise<void> {
  venue = await createTestOrg('venue')
  const admin = serviceClient()

  const supplier = await seedSupplier(venue, 'Venue supplier')
  const { data: category, error: categoryError } = await admin
    .from('categories')
    .insert({ organization_id: venue.id, name: 'Venue shelf' })
    .select('id')
    .single()
  if (categoryError) throw new Error(categoryError.message)

  const gin = await seedProduct(venue, {
    name: 'Venue gin',
    supplier_id: supplier.id,
    par_min: 2,
    par_max: 8,
    openingStock: 1
  })
  const rum = await seedProduct(venue, { name: 'Venue rum', supplier_id: supplier.id })
  const order = await seedOrder(venue, supplier.id, [{ product_id: gin.id, ordered_qty: 7 }])

  const { error: countError } = await venue.client.rpc('apply_count', {
    p_organization_id: venue.id,
    p_counts: [{ product_id: rum.id, counted_qty: 4 }] as never
  })
  if (countError) throw new Error(countError.message)

  const first = async (table: Table) => {
    const { data, error } = await admin
      .from(table)
      .select('id')
      .eq(TABLES[table], venue.id)
      .limit(1)
      .single()
    if (error) throw new Error(`${table}: ${error.message}`)
    return data.id as string
  }

  venueIds = {
    organizations: venue.id,
    memberships: await first('memberships'),
    categories: category.id,
    suppliers: supplier.id,
    products: gin.id,
    productB: rum.id,
    inventory_transactions: await first('inventory_transactions'),
    purchase_orders: order.id,
    purchase_order_lines: order.lineIds[0]!,
    orderLine: order.lineIds[0]!,
    counts: await first('counts')
  }
}

beforeAll(async () => {
  await resetDemo()
  await buildVenue()
  venueBefore = await fingerprint(venue.id)

  guest = await signInAsGuest()
  const { data } = await guest.auth.getUser()
  guestUserId = data.user!.id
})

afterAll(async () => {
  // Every attack below must leave the venue untouched, whatever it returned.
  expect(await fingerprint(venue.id)).toBe(venueBefore)
})

describe('what the guest can reach', () => {
  it('covers every table and function the API serves', async () => {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
    })
    expect(response.ok).toBe(true)
    const spec = (await response.json()) as { paths: Record<string, unknown> }
    const paths = Object.keys(spec.paths).filter((p) => p !== '/')

    const served = paths.filter((p) => !p.startsWith('/rpc/')).map((p) => p.slice(1))
    const functions = paths.filter((p) => p.startsWith('/rpc/')).map((p) => p.slice(5))

    // A failure here means something new is exposed. Add it to TABLES or RPCS
    // and attack it below before changing this expectation.
    expect(served.sort()).toEqual(Object.keys(TABLES).sort())
    expect(functions.sort()).toEqual([...RPCS].sort())
  })
})

describe('reading', () => {
  it.each(Object.keys(TABLES) as Table[])('sees only Demo Kitchen in %s', async (table) => {
    const column = TABLES[table]
    const { data, error } = await guest.from(table).select('*')
    expect(error).toBeNull()
    expect(data!.length, `${table} should not be empty for the guest`).toBeGreaterThan(0)
    for (const row of data! as Array<Record<string, unknown>>) {
      expect(row[column], table).toBe(DEMO_ORG_ID)
    }
  })

  it('sees only its own membership', async () => {
    const { data } = await guest.from('memberships').select('user_id, organization_id')
    expect(data).toEqual([{ user_id: guestUserId, organization_id: DEMO_ORG_ID }])
  })

  it.each(Object.keys(TABLES) as Table[])(
    'finds nothing when asking for a venue %s row by id',
    async (table) => {
      const { data, error } = await guest.from(table).select('*').eq('id', venueIds[table])
      expect(error).toBeNull()
      expect(data).toEqual([])
    }
  )

  it('finds nothing when filtering on the venue organization', async () => {
    for (const table of Object.keys(TABLES) as Table[]) {
      const { data } = await guest.from(table).select('*').eq(TABLES[table], venue.id)
      expect(data, table).toEqual([])
    }
  })

  it('signed out, sees nothing at all', async () => {
    const anon = anonClient()
    for (const table of Object.keys(TABLES) as Table[]) {
      const { data } = await anon.from(table).select('*')
      expect(data ?? [], table).toEqual([])
    }
  })
})

describe('writing', () => {
  const demoSupplier = DEMO_DATA.suppliers[0]!.id
  const demoProduct = DEMO_DATA.products[0]!.id
  const demoOrder = DEMO_DATA.orders.find((o) => o.status === 'placed')!.id

  /** A row the guest may legitimately insert, except that it names the venue. */
  const intoVenue = (): Record<Exclude<Table, 'organizations'>, Record<string, unknown>> => ({
    memberships: { user_id: guestUserId, organization_id: venue.id },
    categories: { organization_id: venue.id, name: 'Planted category' },
    suppliers: { organization_id: venue.id, name: 'Planted supplier' },
    products: { organization_id: venue.id, name: 'Planted product', stock_unit: 'each' },
    inventory_transactions: {
      organization_id: venue.id,
      product_id: venueIds.products,
      type: 'adjusted',
      quantity: -1,
      source: 'guest attack'
    },
    purchase_orders: { organization_id: venue.id, supplier_id: venueIds.suppliers },
    purchase_order_lines: {
      organization_id: venue.id,
      purchase_order_id: venueIds.purchase_orders,
      product_id: venueIds.productB,
      ordered_qty: 1
    },
    counts: { organization_id: venue.id, product_id: venueIds.products, counted_qty: 0 }
  })

  const insertable = Object.keys(TABLES).filter((t) => t !== 'organizations') as Array<
    Exclude<Table, 'organizations'>
  >

  it.each(insertable)('cannot insert a %s row into the venue', async (table) => {
    const { data, error } = await guest.from(table).insert(intoVenue()[table]).select()
    expect(error, table).not.toBeNull()
    expect(data).toBeNull()
  })

  it('cannot create an organization', async () => {
    const { error } = await guest.from('organizations').insert({ name: 'Planted organization' })
    expect(error).not.toBeNull()
  })

  it.each(Object.keys(TABLES) as Table[])(
    'changes nothing when updating a venue %s row',
    async (table) => {
      const change: Record<Table, Record<string, unknown>> = {
        organizations: { name: 'Taken over' },
        memberships: { user_id: guestUserId },
        categories: { name: 'Taken over' },
        suppliers: { name: 'Taken over' },
        products: { name: 'Taken over' },
        inventory_transactions: { quantity: 999 },
        purchase_orders: { status: 'received' },
        purchase_order_lines: { ordered_qty: 999 },
        counts: { counted_qty: 999 }
      }
      const { data } = await guest
        .from(table)
        .update(change[table])
        .eq('id', venueIds[table])
        .select()
      // Refused outright or matched nothing: either way, no row came back.
      expect(data ?? []).toEqual([])
    }
  )

  it.each(Object.keys(TABLES) as Table[])(
    'changes nothing when deleting a venue %s row',
    async (table) => {
      const { data } = await guest.from(table).delete().eq('id', venueIds[table]).select()
      expect(data ?? []).toEqual([])
    }
  )

  it('cannot move a Demo Kitchen row into the venue', async () => {
    const { error } = await guest
      .from('products')
      .update({ organization_id: venue.id })
      .eq('id', demoProduct)
    expect(error).not.toBeNull()

    const [row] = (await rowsOf('products', DEMO_ORG_ID)).filter(
      (p) => (p as { id: string }).id === demoProduct
    )
    expect(row).toBeDefined()
  })

  describe('pairing a Demo Kitchen row with a venue row', () => {
    it('cannot write a ledger row against a venue product', async () => {
      const { error } = await guest.from('inventory_transactions').insert({
        organization_id: DEMO_ORG_ID,
        product_id: venueIds.products,
        type: 'adjusted',
        quantity: -1,
        source: 'guest attack'
      })
      expect(error).not.toBeNull()
    })

    it('cannot give a demo product a venue supplier or category', async () => {
      for (const change of [
        { supplier_id: venueIds.suppliers },
        { category_id: venueIds.categories }
      ]) {
        const { error } = await guest.from('products').update(change).eq('id', demoProduct)
        expect(error, JSON.stringify(change)).not.toBeNull()
      }
    })

    it('cannot put a venue product on a demo order, or a demo product on a venue order', async () => {
      const onDemoOrder = await guest.from('purchase_order_lines').insert({
        organization_id: DEMO_ORG_ID,
        purchase_order_id: demoOrder,
        product_id: venueIds.productB,
        ordered_qty: 1
      })
      expect(onDemoOrder.error).not.toBeNull()

      const onVenueOrder = await guest.from('purchase_order_lines').insert({
        organization_id: DEMO_ORG_ID,
        purchase_order_id: venueIds.purchase_orders,
        product_id: demoProduct,
        ordered_qty: 1
      })
      expect(onVenueOrder.error).not.toBeNull()
    })

    it('cannot order from a venue supplier or count a venue product', async () => {
      const order = await guest
        .from('purchase_orders')
        .insert({ organization_id: DEMO_ORG_ID, supplier_id: venueIds.suppliers })
      expect(order.error).not.toBeNull()

      const count = await guest
        .from('counts')
        .insert({ organization_id: DEMO_ORG_ID, product_id: venueIds.products, counted_qty: 0 })
      expect(count.error).not.toBeNull()
    })

    it('can still use its own supplier normally (the refusals are not blanket)', async () => {
      const { error } = await guest
        .from('products')
        .update({ supplier_id: demoSupplier })
        .eq('id', demoProduct)
      expect(error).toBeNull()
    })
  })
})

describe('functions', () => {
  it('generate_suggested_order returns nothing for the venue', async () => {
    const { data, error } = await guest.rpc('generate_suggested_order', {
      p_organization_id: venue.id
    })
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('apply_count refuses venue products', async () => {
    const { error } = await guest.rpc('apply_count', {
      p_organization_id: venue.id,
      p_counts: [{ product_id: venueIds.products, counted_qty: 0 }] as never
    })
    expect(error).not.toBeNull()
  })

  it('apply_count will not count venue products into Demo Kitchen either', async () => {
    const { error } = await guest.rpc('apply_count', {
      p_organization_id: DEMO_ORG_ID,
      p_counts: [{ product_id: venueIds.products, counted_qty: 0 }] as never
    })
    expect(error).not.toBeNull()
  })

  it('confirm_delivery cannot receive a venue order', async () => {
    const { error } = await guest.rpc('confirm_delivery', {
      p_purchase_order_id: venueIds.purchase_orders,
      p_lines: [{ line_id: venueIds.orderLine, received_qty: 50 }] as never
    })
    expect(error).not.toBeNull()
  })

  it('recalculate_all_stock is not callable', async () => {
    const { error } = await guest.rpc('recalculate_all_stock')
    expect(error).not.toBeNull()
  })

  it('user_organization_ids reports Demo Kitchen alone', async () => {
    const { data, error } = await guest.rpc('user_organization_ids')
    expect(error).toBeNull()
    expect(data).toEqual([DEMO_ORG_ID])
  })
})

describe('afterwards', () => {
  it('left every venue row exactly as it was', async () => {
    expect(await fingerprint(venue.id)).toBe(venueBefore)
  })
})
