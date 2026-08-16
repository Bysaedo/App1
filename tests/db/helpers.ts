import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import type { Database } from '../../types/database.types'

/**
 * Shared setup for the database tests.
 *
 * These run against the LOCAL Supabase stack (`npm run db:start`). The keys
 * below are the fixed local development keys the CLI prints on every machine —
 * they are not secrets and grant nothing beyond a throwaway container.
 *
 * ISOLATION BY ORGANIZATION, NOT BY CLEANUP. Every test builds its own
 * organization with a fresh id, and every assertion is scoped to it. That means
 * leftover rows from an earlier run cannot affect a later one, and no teardown
 * is needed — which matters because the ledger is append-only by design, so
 * deleting an organization with transactions is deliberately blocked. Wiping
 * the slate is `npm run db:reset`.
 */
export const SUPABASE_URL = process.env.TEST_SUPABASE_URL ?? 'http://127.0.0.1:54351'
export const ANON_KEY =
  process.env.TEST_SUPABASE_ANON_KEY ?? 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'
export const SERVICE_KEY =
  process.env.TEST_SUPABASE_SERVICE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

export const TEST_PASSWORD = 'testpass123'

export type Client = SupabaseClient<Database>

/** Bypasses RLS. Setup only — never used for the assertions that prove isolation. */
export function serviceClient(): Client {
  return createClient<Database>(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
}

/** An anonymous client, for proving a signed-out caller sees nothing. */
export function anonClient(): Client {
  return createClient<Database>(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
}

export interface TestOrg {
  id: string
  name: string
  email: string
  userId: string
  /** Signed in as a member of this organization. Subject to RLS. */
  client: Client
}

/**
 * Builds an organization with one signed-in member.
 *
 * The email carries a random suffix so repeated runs never collide on
 * auth.users' unique email constraint.
 */
export async function createTestOrg(label = 'org'): Promise<TestOrg> {
  const admin = serviceClient()
  const suffix = randomUUID().slice(0, 8)
  const name = `${label}-${suffix}`
  const email = `${label}-${suffix}@test.local`

  const { data: org, error: orgError } = await admin
    .from('organizations')
    .insert({ name })
    .select('id')
    .single()
  if (orgError) throw new Error(`createTestOrg(${label}): ${orgError.message}`)

  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email,
    password: TEST_PASSWORD,
    email_confirm: true
  })
  if (userError) throw new Error(`createTestOrg(${label}) user: ${userError.message}`)

  const { error: memberError } = await admin
    .from('memberships')
    .insert({ user_id: created.user.id, organization_id: org.id })
  if (memberError) throw new Error(`createTestOrg(${label}) membership: ${memberError.message}`)

  const client = anonClient()
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password: TEST_PASSWORD
  })
  if (signInError) throw new Error(`createTestOrg(${label}) sign-in: ${signInError.message}`)

  return { id: org.id, name, email, userId: created.user.id, client }
}

export interface SeedProductInput {
  name?: string
  stock_unit?: string
  pack_size?: number | null
  bottle_size_ml?: number | null
  pour_size_oz?: number | null
  par_min?: number | null
  par_max?: number | null
  supplier_id?: string | null
  /** Opening stock, written as a ledger transaction — never set on the column. */
  openingStock?: number
}

/**
 * Creates a product, optionally with opening stock.
 *
 * Opening stock goes in as an 'adjusted' ledger row rather than by setting
 * current_stock, because the guard trigger rejects direct writes to that column
 * — the tests have to respect the same invariant as the app.
 */
export async function seedProduct(
  org: TestOrg,
  input: SeedProductInput = {}
): Promise<{ id: string; name: string }> {
  const admin = serviceClient()

  const { data: product, error } = await admin
    .from('products')
    .insert({
      organization_id: org.id,
      name: input.name ?? `product-${randomUUID().slice(0, 8)}`,
      stock_unit: input.stock_unit ?? 'bottle',
      pack_size: input.pack_size ?? null,
      bottle_size_ml: input.bottle_size_ml ?? null,
      pour_size_oz: input.pour_size_oz ?? null,
      par_min: input.par_min ?? null,
      par_max: input.par_max ?? null,
      supplier_id: input.supplier_id ?? null
    })
    .select('id, name')
    .single()
  if (error) throw new Error(`seedProduct: ${error.message}`)

  if (input.openingStock && input.openingStock !== 0) {
    const { error: txError } = await admin.from('inventory_transactions').insert({
      organization_id: org.id,
      product_id: product.id,
      type: 'adjusted',
      quantity: input.openingStock,
      source: 'test opening stock'
    })
    if (txError) throw new Error(`seedProduct opening stock: ${txError.message}`)
  }

  return product
}

export async function seedSupplier(
  org: TestOrg,
  name?: string
): Promise<{ id: string; name: string }> {
  const admin = serviceClient()
  const { data, error } = await admin
    .from('suppliers')
    .insert({ organization_id: org.id, name: name ?? `supplier-${randomUUID().slice(0, 8)}` })
    .select('id, name')
    .single()
  if (error) throw new Error(`seedSupplier: ${error.message}`)
  return data
}

/** Creates a purchase order with lines, in the given status. */
export async function seedOrder(
  org: TestOrg,
  supplierId: string,
  lines: Array<{ product_id: string; ordered_qty: number; suggested_qty?: number }>,
  status: 'suggested' | 'placed' | 'received' = 'placed'
): Promise<{ id: string; lineIds: string[] }> {
  const admin = serviceClient()

  const { data: order, error } = await admin
    .from('purchase_orders')
    .insert({ organization_id: org.id, supplier_id: supplierId, status })
    .select('id')
    .single()
  if (error) throw new Error(`seedOrder: ${error.message}`)

  const { data: created, error: lineError } = await admin
    .from('purchase_order_lines')
    .insert(
      lines.map((l) => ({
        organization_id: org.id,
        purchase_order_id: order.id,
        product_id: l.product_id,
        ordered_qty: l.ordered_qty,
        suggested_qty: l.suggested_qty ?? l.ordered_qty
      }))
    )
    .select('id')
  if (lineError) throw new Error(`seedOrder lines: ${lineError.message}`)

  return { id: order.id, lineIds: created.map((l) => l.id) }
}

/** Reads current_stock straight from the cache column. */
export async function currentStock(productId: string): Promise<number> {
  const admin = serviceClient()
  const { data, error } = await admin
    .from('products')
    .select('current_stock')
    .eq('id', productId)
    .single()
  if (error) throw new Error(`currentStock: ${error.message}`)
  return Number(data.current_stock)
}

/**
 * Adds decimals without floating-point drift, by scaling to integers first.
 *
 * Needed because the naive version is wrong in a way that matters here:
 * 0.1 + 0.2 + 0.3 is 0.6000000000000001 in float64, so a JavaScript sum
 * disagrees with the exact total Postgres computes in `numeric`. That is not a
 * quirk of the test — it is the reason stock totals are summed in the database
 * and never accumulated in the client.
 */
function exactSum(values: Array<number | string>): number {
  const text = values.map((v) => String(v))

  let decimals = 0
  for (const value of text) {
    const point = value.indexOf('.')
    if (point >= 0) decimals = Math.max(decimals, value.length - point - 1)
  }

  const scale = 10 ** decimals
  let total = 0
  for (const value of text) total += Math.round(Number(value) * scale)
  return total / scale
}

/** Recomputes stock from the ledger — the figure current_stock is supposed to equal. */
export async function ledgerSum(productId: string): Promise<number> {
  const admin = serviceClient()
  const { data, error } = await admin
    .from('inventory_transactions')
    .select('quantity')
    .eq('product_id', productId)
  if (error) throw new Error(`ledgerSum: ${error.message}`)
  return exactSum((data ?? []).map((row) => row.quantity as number))
}

export async function transactionsFor(productId: string) {
  const admin = serviceClient()
  const { data, error } = await admin
    .from('inventory_transactions')
    .select('id, type, quantity, source')
    .eq('product_id', productId)
    .order('occurred_at', { ascending: true })
  if (error) throw new Error(`transactionsFor: ${error.message}`)
  return data ?? []
}
