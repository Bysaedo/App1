import { describe, it, expect, beforeAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  anonClient,
  createTestOrg,
  SUPABASE_URL,
  SERVICE_KEY,
  type Client,
  type TestOrg
} from './helpers'

/**
 * Who may call the database's functions.
 *
 * The publishable key ships in every browser, so "signed out" means anyone on
 * the internet. A signed-out caller must be able to run no function at all.
 * Signed-in users keep exactly what the app needs.
 *
 * This exists because recalculate_all_stock(), a cross-organization SECURITY
 * DEFINER function meant for the service role only, turned out to be callable
 * by anyone: Postgres grants EXECUTE to PUBLIC by default, and the migration
 * revoked it from anon and authenticated, which inherit through PUBLIC anyway.
 * Fixed in 20261211063444_revoke_function_execute_from_public.sql.
 *
 * The function list comes from the live API, so a new function that keeps the
 * default grant fails here until it is added below and its grant decided.
 */

/**
 * Arguments that make each call valid, so a refusal can only mean "not
 * allowed". A wrong signature would come back as "function not found"
 * (PGRST202), which the assertions below do not accept as a refusal.
 */
const CALLS: Record<string, (orgId: string) => Record<string, unknown> | undefined> = {
  apply_count: (orgId) => ({ p_organization_id: orgId, p_counts: [] }),
  confirm_delivery: () => ({ p_purchase_order_id: randomUUID(), p_lines: [] }),
  generate_suggested_order: (orgId) => ({ p_organization_id: orgId }),
  recalculate_all_stock: () => undefined,
  user_organization_ids: () => undefined
}

/** What signed-in users may run: the RLS helper and the app's RPCs. */
const SIGNED_IN = [
  'apply_count',
  'confirm_delivery',
  'generate_suggested_order',
  'user_organization_ids'
]

const PERMISSION_DENIED = '42501'

async function servedFunctions(): Promise<string[]> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  })
  const spec = (await response.json()) as { paths: Record<string, unknown> }
  return Object.keys(spec.paths)
    .filter((p) => p.startsWith('/rpc/'))
    .map((p) => p.slice(5))
    .sort()
}

async function call(client: Client, fn: string, orgId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- called by name from the live list
  return (client as any).rpc(fn, CALLS[fn]!(orgId)) as Promise<{
    data: unknown
    error: { code: string; message: string } | null
  }>
}

describe('function grants', () => {
  let org: TestOrg

  beforeAll(async () => {
    org = await createTestOrg('grants')
  })

  it('knows every function the API serves', async () => {
    expect(await servedFunctions()).toEqual(Object.keys(CALLS).sort())
  })

  it.each(Object.keys(CALLS))('a signed-out caller cannot run %s', async (fn) => {
    const { error } = await call(anonClient(), fn, org.id)
    expect(error?.code, `${fn}: ${error?.message ?? 'no error'}`).toBe(PERMISSION_DENIED)
  })

  it.each(SIGNED_IN)('a signed-in user can run %s', async (fn) => {
    const { error } = await call(org.client, fn, org.id)
    // confirm_delivery is called with an order that does not exist, so it may
    // fail on that; what matters is that it was allowed to run.
    expect(error?.code, `${fn}: ${error?.message}`).not.toBe(PERMISSION_DENIED)
    if (fn !== 'confirm_delivery') expect(error, fn).toBeNull()
  })

  it('a signed-in user still resolves their own organization', async () => {
    const { data } = await org.client.rpc('user_organization_ids')
    expect(data).toEqual([org.id])
  })

  it('a signed-in user cannot run recalculate_all_stock', async () => {
    const { error } = await call(org.client, 'recalculate_all_stock', org.id)
    expect(error?.code).toBe(PERMISSION_DENIED)
  })
})
