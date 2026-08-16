import type { Database } from '~~/types/database.types'

type SupplierRow = Database['public']['Tables']['suppliers']['Row']
type SupplierInsert = Database['public']['Tables']['suppliers']['Insert']
type SupplierUpdate = Database['public']['Tables']['suppliers']['Update']

export type Supplier = Pick<SupplierRow, 'id' | 'name' | 'contact' | 'order_method'>

/** Fields a caller supplies. organization_id comes from the caller's org, not the form. */
export type SupplierInput = Omit<SupplierInsert, 'id' | 'organization_id' | 'created_at'>
export type SupplierPatch = Omit<SupplierUpdate, 'id' | 'organization_id' | 'created_at'>

/**
 * Suppliers — vendor-agnostic names the user types in.
 *
 * No `.eq('organization_id', ...)` on reads: the RLS policy already restricts
 * rows to the caller's organization, so filtering here would be redundant and
 * would make every read wait on organization resolution first. Writes DO carry
 * it, because an INSERT has to state which organization the row belongs to.
 *
 * When multi-org lands (Phase 1.5) reads will need an explicit filter for the
 * selected org — RLS alone will no longer narrow it to one.
 */
export const useSuppliers = () => {
  const supabase = useSupabaseClient<Database>()
  const { organizationId } = useOrganization()

  const {
    data: suppliers,
    status,
    error,
    refresh
  } = useEntityList<Supplier>('suppliers', async () => {
    const { data, error: queryError } = await supabase
      .from('suppliers')
      .select('id, name, contact, order_method')
      .order('name', { ascending: true })

    if (queryError) throw queryError
    return data ?? []
  })

  function requireOrganization(): string {
    const id = organizationId.value
    if (!id) {
      throw new DataAccessError('No organization is resolved yet, so nothing can be saved.')
    }
    return id
  }

  async function createSupplier(input: SupplierInput): Promise<Supplier> {
    const created = await runMutation(
      () =>
        supabase
          .from('suppliers')
          .insert({ ...input, organization_id: requireOrganization() })
          .select('id, name, contact, order_method')
          .single(),
      'Could not create the supplier.'
    )
    await refresh()
    return created
  }

  async function updateSupplier(id: string, patch: SupplierPatch): Promise<Supplier> {
    const updated = await runMutation(
      () =>
        supabase
          .from('suppliers')
          .update(patch)
          .eq('id', id)
          .select('id, name, contact, order_method')
          .single(),
      'Could not update the supplier.'
    )
    await refresh()
    return updated
  }

  /**
   * Deleting a supplier still referenced by a product fails at the database —
   * the foreign key is ON DELETE RESTRICT, so the products keep their supplier
   * rather than silently losing it. The error message surfaces as-is.
   */
  async function deleteSupplier(id: string): Promise<void> {
    await runMutation(
      () => supabase.from('suppliers').delete().eq('id', id),
      'Could not delete the supplier.'
    )
    await refresh()
  }

  return { suppliers, status, error, refresh, createSupplier, updateSupplier, deleteSupplier }
}
