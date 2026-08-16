import type { Database } from '~~/types/database.types'

export type SupplierListItem = Pick<
  Database['public']['Tables']['suppliers']['Row'],
  'id' | 'name' | 'contact' | 'order_method'
>

/**
 * Read-only supplier list.
 *
 * Layer 2 scope: this exists to prove the session → RLS → data chain end to
 * end. Creating, editing and deleting suppliers belong to the suppliers
 * feature slice, not to auth.
 *
 * No `.eq('organization_id', ...)` filter: the RLS policy on suppliers already
 * restricts rows to the caller's organization, so filtering client-side would
 * be redundant and would force a needless wait on organization resolution
 * before this query could start. When multi-org lands (Phase 1.5) and a user
 * can belong to several organizations, this will need an explicit filter for
 * the *selected* org — RLS alone will no longer narrow it to one.
 */
export const useSuppliers = () => {
  const supabase = useSupabaseClient<Database>()
  const user = useSupabaseUser()

  const {
    data: suppliers,
    status,
    error,
    refresh
  } = useAsyncData<SupplierListItem[]>(
    'suppliers',
    async () => {
      if (!user.value) return []

      const { data, error: queryError } = await supabase
        .from('suppliers')
        .select('id, name, contact, order_method')
        .order('name', { ascending: true })

      if (queryError) throw queryError
      return data ?? []
    },
    {
      default: () => [],
      watch: [() => user.value?.id]
    }
  )

  return { suppliers, status, error, refresh }
}
