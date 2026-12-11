import type { SupabaseClient } from '@supabase/supabase-js'
import { anonClient, serviceClient, type Client } from './helpers'
import { resetDemoKitchen, type ResetResult } from '../../scripts/demoSeed.ts'
import { DEMO_ORG_ID } from '../../app/utils/demo'
import type { Database } from '../../types/database.types'

/**
 * Demo Kitchen for the database tests.
 *
 * Unlike the other tests, these cannot build a fresh organization each time:
 * Demo Kitchen has one fixed id, so every run shares it. That is fine because
 * the reset is exactly the tool that puts it back, and every test that uses it
 * starts by running the reset.
 *
 * The guest login is a test value. If you ran demo:reset:local by hand with
 * other credentials, a test run will switch the local guest to these;
 * `npm run db:reset` wipes the slate either way.
 */
export const TEST_GUEST = { email: 'guest-demo@test.local', password: 'guest-demo-pass' }

export async function resetDemo(): Promise<ResetResult> {
  return resetDemoKitchen(serviceClient(), { apply: true, create: true, guest: TEST_GUEST })
}

/** Signed in as the guest with the publishable key, as a visitor would be. */
export async function signInAsGuest(credentials = TEST_GUEST): Promise<Client> {
  const client = anonClient()
  const { error } = await client.auth.signInWithPassword(credentials)
  if (error) throw new Error(`guest sign-in: ${error.message}`)
  return client
}

type TableName = keyof Database['public']['Tables']

/** Every row an organization owns in one table, read past RLS, in a stable order. */
export async function rowsOf(table: TableName, organizationId: string) {
  const column = table === 'organizations' ? 'id' : 'organization_id'
  // Untyped on purpose: one helper over every table, filtering on a column
  // name the typed client cannot prove exists on all of them.
  const admin = serviceClient() as unknown as SupabaseClient
  const { data, error } = await admin.from(table).select('*').eq(column, organizationId).order('id')
  if (error) throw new Error(`rowsOf(${table}): ${error.message}`)
  return data ?? []
}

/** Every table an organization's data lives in. */
export const ORGANIZATION_TABLES: TableName[] = [
  'organizations',
  'memberships',
  'categories',
  'suppliers',
  'products',
  'inventory_transactions',
  'purchase_orders',
  'purchase_order_lines',
  'counts'
]

/** A copy of everything an organization owns, to prove later that nothing moved. */
export async function fingerprint(organizationId: string): Promise<string> {
  const parts: Record<string, unknown> = {}
  for (const table of ORGANIZATION_TABLES) parts[table] = await rowsOf(table, organizationId)
  return JSON.stringify(parts)
}

export { DEMO_ORG_ID }
