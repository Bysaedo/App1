/**
 * Creates Demo Kitchen, or returns it to its starting state.
 *
 * Run by hand, with the secret key from a local env file. Never from CI, never
 * from the app: the secret key bypasses RLS, and this script is trusted to use
 * it on Demo Kitchen alone.
 *
 * What keeps it on Demo Kitchen alone:
 *   - It only ever addresses DEMO_ORG_ID, and assertDemoOrganization refuses
 *     unless that organization is named Demo Kitchen and has no member but the
 *     guest.
 *   - Every read, update and delete is filtered on that organization id, on
 *     top of the row ids the plan names.
 *   - Before upserting by id, it checks none of the demo ids belong to another
 *     organization, so an upsert can never rewrite someone else's row.
 *   - It refuses if the guest belongs to any other organization.
 *   - Dry run is the default. Nothing is written without --apply.
 *
 * The decisions live in scripts/lib/demoReset.ts, which is pure and unit-
 * tested; this file reads Demo Kitchen, hands the snapshot to the planner and
 * carries out the plan. Stock moves only through the ledger: backdated history
 * rows on the first run, then apply_count, which adds 'counted' rows for any
 * difference. No ledger row is ever updated or deleted.
 *
 * Usage:
 *   npm run demo:reset:local                     -- dry run against the local stack
 *   npm run demo:reset:local -- --apply
 *   npm run demo:reset -- --create               -- first run against .env's project
 *   npm run demo:reset -- --create --apply
 *
 * Needs SUPABASE_URL, SUPABASE_SERVICE_KEY (or SUPABASE_SECRET_KEY), and the
 * guest login: NUXT_PUBLIC_GUEST_EMAIL and NUXT_PUBLIC_GUEST_PASSWORD.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { pathToFileURL } from 'node:url'
import type { Database } from '../types/database.types.ts'
import { DEMO_ORG_ID, DEMO_ORG_NAME } from '../app/utils/demo.ts'
import { DEMO_DATA } from './lib/demoData.ts'
import {
  assertDemoOrganization,
  assertGuestOnlyInDemo,
  planDemoReset,
  EMPTY_SNAPSHOT,
  type DemoResetPlan,
  type DemoSnapshot
} from './lib/demoReset.ts'

type Client = SupabaseClient<Database>
/** Tables whose rows carry organization_id, which every query here filters on. */
type TableName = Exclude<keyof Database['public']['Tables'], 'organizations'>

export interface ResetOptions {
  /** Write. Without it, the plan is reported and nothing changes. */
  apply: boolean
  /** Allowed to create Demo Kitchen if it does not exist yet. */
  create: boolean
  guest: { email: string; password: string }
  now?: Date
  log?: (line: string) => void
}

export interface ResetResult {
  applied: boolean
  createdOrganization: boolean
  createdGuest: boolean
  guestUserId: string | null
  plan: DemoResetPlan
  /** History rows plus apply_count's adjustments. Zero on a clean second run. */
  ledgerRowsWritten: number
}

/** PostgREST caps a response (1000 rows by default); the ledger outgrows that. */
const PAGE = 1000
/** Keeps `id=in.(...)` filters well inside URL length limits. */
const CHUNK = 100

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK))
  return out
}

function fail(step: string, error: { message: string } | null): void {
  if (error) throw new Error(`${step}: ${error.message}`)
}

/** Every Demo Kitchen row of a table, page by page. */
async function selectAll<Row>(client: Client, table: TableName, columns: string): Promise<Row[]> {
  const rows: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq('organization_id', DEMO_ORG_ID)
      .order('id')
      .range(from, from + PAGE - 1)
    fail(`reading ${table}`, error)
    rows.push(...((data ?? []) as Row[]))
    if (!data || data.length < PAGE) return rows
  }
}

async function readSnapshot(client: Client): Promise<DemoSnapshot> {
  const [categories, suppliers, products, orders, orderLines, ledger, counts] = await Promise.all([
    selectAll<{ id: string }>(client, 'categories', 'id'),
    selectAll<{ id: string }>(client, 'suppliers', 'id'),
    selectAll<{ id: string; name: string }>(client, 'products', 'id, name'),
    selectAll<{ id: string }>(client, 'purchase_orders', 'id'),
    selectAll<DemoSnapshot['orderLines'][number]>(
      client,
      'purchase_order_lines',
      'id, purchase_order_id, product_id'
    ),
    selectAll<DemoSnapshot['ledger'][number]>(
      client,
      'inventory_transactions',
      'product_id, quantity, source'
    ),
    selectAll<{ product_id: string }>(client, 'counts', 'product_id')
  ])
  return {
    categories,
    suppliers,
    products,
    orders,
    orderLines,
    ledger,
    countedProductIds: [...new Set(counts.map((c) => c.product_id))]
  }
}

/**
 * Refuses if any demo id already belongs to another organization.
 *
 * Upserts resolve conflicts on id alone. If a demo id were somehow in use
 * elsewhere, the upsert would rewrite that row and move it into Demo Kitchen.
 * The ids are SHA-1 derived, so this should never fire, but the cost of being
 * wrong is another organization's data, and the check is a handful of reads.
 */
async function assertDemoIdsUnclaimed(client: Client): Promise<void> {
  const checks: Array<[TableName, string[]]> = [
    ['categories', DEMO_DATA.categories.map((c) => c.id)],
    ['suppliers', DEMO_DATA.suppliers.map((s) => s.id)],
    ['products', DEMO_DATA.products.map((p) => p.id)],
    ['purchase_orders', DEMO_DATA.orders.map((o) => o.id)],
    ['purchase_order_lines', DEMO_DATA.orders.flatMap((o) => o.lines.map((l) => l.id))]
  ]
  for (const [table, ids] of checks) {
    for (const part of chunks(ids)) {
      const { data, error } = await client
        .from(table)
        .select('id, organization_id')
        .in('id', part)
        .neq('organization_id', DEMO_ORG_ID)
      fail(`checking ${table} ids`, error)
      if (data?.length) {
        throw new Error(
          `Refusing to reset: ${table} row ${data[0]!.id} has a Demo Kitchen id but belongs to organization ${data[0]!.organization_id}.`
        )
      }
    }
  }
}

async function findUserByEmail(client: Client, email: string): Promise<string | null> {
  const wanted = email.toLowerCase()
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 })
    fail('listing users', error)
    const match = data.users.find((u) => u.email?.toLowerCase() === wanted)
    if (match) return match.id
    if (data.users.length < 1000) return null
  }
}

async function guestOrganizationIds(client: Client, userId: string): Promise<string[]> {
  const { data, error } = await client
    .from('memberships')
    .select('organization_id')
    .eq('user_id', userId)
  fail('reading the guest’s memberships', error)
  return (data ?? []).map((m) => m.organization_id)
}

/**
 * Puts the guest's login back: email, password, confirmed, not banned, no MFA.
 * The guest login is public, so any visitor can change these through the
 * Supabase API and lock everyone else out. This is the fix.
 */
async function restoreGuest(client: Client, userId: string, guest: ResetOptions['guest']) {
  const { error } = await client.auth.admin.updateUserById(userId, {
    email: guest.email,
    password: guest.password,
    email_confirm: true,
    ban_duration: 'none'
  })
  fail('restoring the guest login', error)

  const { data, error: listError } = await client.auth.admin.mfa.listFactors({ userId })
  fail('listing the guest’s MFA factors', listError)
  for (const factor of data?.factors ?? []) {
    const { error: deleteError } = await client.auth.admin.mfa.deleteFactor({
      id: factor.id,
      userId
    })
    fail('removing a guest MFA factor', deleteError)
  }
}

async function deleteByIds(
  client: Client,
  table: TableName,
  ids: string[],
  column: 'id' | 'product_id' = 'id'
) {
  for (const part of chunks(ids)) {
    const { error } = await client
      .from(table)
      .delete()
      .eq('organization_id', DEMO_ORG_ID)
      .in(column, part)
    fail(`deleting from ${table}`, error)
  }
}

async function upsert(client: Client, table: TableName, rows: object[]) {
  if (!rows.length) return
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- one helper over five tables; rows are typed by the planner
  const { error } = await client.from(table).upsert(rows as any, { onConflict: 'id' })
  fail(`restoring ${table}`, error)
}

async function carryOut(client: Client, plan: DemoResetPlan): Promise<number> {
  await upsert(
    client,
    'categories',
    plan.upsertCategories.filter((c) => c.parent_id === null)
  )
  await upsert(
    client,
    'categories',
    plan.upsertCategories.filter((c) => c.parent_id !== null)
  )
  await upsert(client, 'suppliers', plan.upsertSuppliers)
  await upsert(client, 'products', plan.upsertProducts)

  await deleteByIds(client, 'purchase_orders', plan.deleteOrders)
  await deleteByIds(client, 'purchase_order_lines', plan.deleteOrderLines)
  await upsert(client, 'purchase_orders', plan.upsertOrders)
  await upsert(client, 'purchase_order_lines', plan.upsertOrderLines)

  await deleteByIds(client, 'counts', plan.deleteCountsForProducts, 'product_id')
  await deleteByIds(client, 'products', plan.deleteProducts)
  for (const part of chunks(plan.detachProducts)) {
    const { error } = await client
      .from('products')
      .update({ supplier_id: null, category_id: null, par_min: null, par_max: null })
      .eq('organization_id', DEMO_ORG_ID)
      .in('id', part)
    fail('detaching visitor products', error)
  }

  for (const part of chunks(plan.deleteCategories)) {
    const { error } = await client
      .from('categories')
      .update({ parent_id: null })
      .eq('organization_id', DEMO_ORG_ID)
      .in('id', part)
    fail('detaching visitor categories', error)
  }
  await deleteByIds(client, 'categories', plan.deleteCategories)
  await deleteByIds(client, 'suppliers', plan.deleteSuppliers)

  if (plan.writeHistory.length) {
    const { error } = await client.from('inventory_transactions').insert(plan.writeHistory)
    fail('writing delivery history', error)
  }

  let adjustments = 0
  if (plan.stockChanges.length) {
    const { data, error } = await client.rpc('apply_count', {
      p_organization_id: DEMO_ORG_ID,
      p_counts: plan.stockChanges.map((c) => ({
        product_id: c.productId,
        counted_qty: c.target
      })) as never
    })
    fail('counting stock back', error)
    adjustments = (data as unknown as { adjustments_written: number }).adjustments_written
  }

  return plan.writeHistory.length + adjustments
}

/** The plan in a few lines, for the dry run and the log of a real one. */
export function describePlan(plan: DemoResetPlan, snapshot: DemoSnapshot): string[] {
  const names = new Map(snapshot.products.map((p) => [p.id, p.name]))
  const named = (ids: string[]) => ids.map((id) => names.get(id) ?? id).join(', ')
  const lines = [
    `Restore ${plan.upsertCategories.length} categories, ${plan.upsertSuppliers.length} suppliers, ` +
      `${plan.upsertProducts.length} products, ${plan.upsertOrders.length} orders ` +
      `(${plan.upsertOrderLines.length} lines)`
  ]
  if (plan.deleteOrders.length) lines.push(`Delete ${plan.deleteOrders.length} visitor order(s)`)
  if (plan.deleteOrderLines.length) {
    lines.push(`Delete ${plan.deleteOrderLines.length} line(s) visitors added or moved`)
  }
  if (plan.deleteProducts.length) {
    lines.push(`Delete visitor product(s): ${named(plan.deleteProducts)}`)
  }
  if (plan.detachProducts.length) {
    lines.push(
      `Keep (ledger history, so not deletable), detached at zero: ${named(plan.detachProducts)}`
    )
  }
  if (plan.deleteSuppliers.length) {
    lines.push(`Delete ${plan.deleteSuppliers.length} visitor supplier(s)`)
  }
  if (plan.deleteCategories.length) {
    lines.push(`Delete ${plan.deleteCategories.length} visitor categor(ies)`)
  }
  if (plan.writeHistory.length) {
    lines.push(`Write ${plan.writeHistory.length} backdated delivery ledger row(s)`)
  }
  lines.push(
    plan.stockChanges.length
      ? `Count ${plan.stockChanges.length} product(s) back to their starting stock`
      : 'Stock already matches the starting state'
  )
  return lines
}

export async function resetDemoKitchen(
  client: Client,
  options: ResetOptions
): Promise<ResetResult> {
  const log = options.log ?? (() => {})
  const now = options.now ?? new Date()

  // --- 1. guard ---------------------------------------------------------------
  const { data: existing, error: orgError } = await client
    .from('organizations')
    .select('id, name')
    .eq('id', DEMO_ORG_ID)
    .maybeSingle()
  fail('reading Demo Kitchen', orgError)

  let createdOrganization = false
  if (!existing) {
    if (!options.create) assertDemoOrganization(null, []) // throws, pointing at --create

    const { data: sameName, error: nameError } = await client
      .from('organizations')
      .select('id')
      .eq('name', DEMO_ORG_NAME)
    fail('looking for another Demo Kitchen', nameError)
    if (sameName?.length) {
      throw new Error(
        `Refusing to create Demo Kitchen: organization ${sameName[0]!.id} already has that name under another id.`
      )
    }

    createdOrganization = true
    log(`${options.apply ? 'Creating' : 'Would create'} organization "${DEMO_ORG_NAME}"`)
    if (options.apply) {
      const { error } = await client
        .from('organizations')
        .insert({ id: DEMO_ORG_ID, name: DEMO_ORG_NAME })
      fail('creating Demo Kitchen', error)
    }
  }

  const organization = existing ?? { id: DEMO_ORG_ID, name: DEMO_ORG_NAME }
  const { data: memberRows, error: memberError } = await client
    .from('memberships')
    .select('user_id')
    .eq('organization_id', DEMO_ORG_ID)
  fail('reading Demo Kitchen’s members', memberError)
  const member = assertDemoOrganization(
    organization,
    (memberRows ?? []).map((m) => m.user_id)
  )

  // --- 2. guest ---------------------------------------------------------------
  // Found through the membership, not the email: a visitor may have changed it.
  let guestUserId = member
  let createdGuest = false

  if (!guestUserId) {
    guestUserId = await findUserByEmail(client, options.guest.email)
    if (guestUserId) {
      log(`Found the guest user by email; adding them to ${DEMO_ORG_NAME}`)
    } else {
      createdGuest = true
      log(`${options.apply ? 'Creating' : 'Would create'} the guest user`)
      if (options.apply) {
        const { data, error } = await client.auth.admin.createUser({
          email: options.guest.email,
          password: options.guest.password,
          email_confirm: true
        })
        fail('creating the guest user', error)
        guestUserId = data.user!.id
      }
    }
  }

  if (guestUserId) assertGuestOnlyInDemo(await guestOrganizationIds(client, guestUserId))

  await assertDemoIdsUnclaimed(client)

  // --- 3. plan ----------------------------------------------------------------
  const snapshot = createdOrganization ? EMPTY_SNAPSHOT : await readSnapshot(client)
  const plan = planDemoReset(snapshot, { now })
  for (const line of describePlan(plan, snapshot)) log(`  ${line}`)

  if (!options.apply) {
    log('Dry run: nothing was written. Run again with --apply to reset.')
    return {
      applied: false,
      createdOrganization,
      createdGuest,
      guestUserId,
      plan,
      ledgerRowsWritten: 0
    }
  }

  // --- 4. carry it out ----------------------------------------------------------
  if (!member) {
    const { error } = await client
      .from('memberships')
      .insert({ user_id: guestUserId!, organization_id: DEMO_ORG_ID })
    fail('adding the guest to Demo Kitchen', error)
  }
  await restoreGuest(client, guestUserId!, options.guest)

  const ledgerRowsWritten = await carryOut(client, plan)

  // --- 5. check -----------------------------------------------------------------
  // Plan again from what is now in the database. Anything left to do means a
  // step did not land as planned (or a visitor acted mid-reset); say so rather
  // than report success. Running the reset again finishes the job.
  const after = planDemoReset(await readSnapshot(client), { now })
  const leftover = [
    after.deleteOrders,
    after.deleteOrderLines,
    after.deleteProducts,
    after.deleteCategories,
    after.deleteSuppliers,
    after.writeHistory,
    after.stockChanges
  ].some((list) => list.length > 0)
  if (leftover) {
    throw new Error(
      'The reset ran, but Demo Kitchen still differs from its starting state:\n' +
        describePlan(after, snapshot)
          .map((l) => `  ${l}`)
          .join('\n') +
        '\nRun it again.'
    )
  }

  log(`Done. ${ledgerRowsWritten} ledger row(s) written.`)
  return {
    applied: true,
    createdOrganization,
    createdGuest,
    guestUserId,
    plan,
    ledgerRowsWritten
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function requireEnv(name: string, ...fallbacks: string[]): string {
  for (const key of [name, ...fallbacks]) {
    const value = process.env[key]
    if (value && value.trim()) return value.trim()
  }
  throw new Error(`Missing ${name}. Set it in the env file you pass with --env-file.`)
}

async function main() {
  const argv = process.argv.slice(2)
  const apply = argv.includes('--apply')
  const create = argv.includes('--create')

  const url = requireEnv('SUPABASE_URL', 'NUXT_PUBLIC_SUPABASE_URL')
  const serviceKey = requireEnv('SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY')
  const guest = {
    email: requireEnv('NUXT_PUBLIC_GUEST_EMAIL'),
    password: requireEnv('NUXT_PUBLIC_GUEST_PASSWORD')
  }

  const client = createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  })

  console.log(`Demo Kitchen reset against ${new URL(url).host}${apply ? '' : ' (dry run)'}`)
  await resetDemoKitchen(client, { apply, create, guest, log: (line) => console.log(line) })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\nDemo reset failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
