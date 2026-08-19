import type { Database } from '~~/types/database.types'

const SUPPLIER_SELECT = 'id, name, contact, order_method, order_note' as const

type SupplierRow = Database['public']['Tables']['suppliers']['Row']
type SupplierInsert = Database['public']['Tables']['suppliers']['Insert']
type SupplierUpdate = Database['public']['Tables']['suppliers']['Update']

export type Supplier = Pick<SupplierRow, 'id' | 'name' | 'contact' | 'order_method' | 'order_note'>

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
      .select(SUPPLIER_SELECT)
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
          .select(SUPPLIER_SELECT)
          .single(),
      'Could not create the supplier.'
    )
    await refresh()
    return created
  }

  async function updateSupplier(id: string, patch: SupplierPatch): Promise<Supplier> {
    const updated = await runMutation(
      () => supabase.from('suppliers').update(patch).eq('id', id).select(SUPPLIER_SELECT).single(),
      'Could not update the supplier.'
    )
    await refresh()
    return updated
  }

  /**
   * Moves every product from one supplier to another.
   *
   * Exists so that dropping a vendor is a thing the user can actually do. The
   * foreign key is ON DELETE RESTRICT, so a supplier with products cannot be
   * deleted — correctly, since the alternative is products quietly losing the
   * only record of who to buy them from. But left at that, a venue that
   * switches from one depot to another would have to re-point thirty-one
   * products by hand before it could tidy up.
   *
   * Deliberately NOT an RPC, unlike the stock operations. Nothing here touches
   * the ledger: no quantity changes, no transaction is written, and the worst
   * outcome of a half-completed run is that the products have moved and the old
   * supplier is still listed — visible on this very screen, and fixed by
   * pressing delete again. CLAUDE.md reserves RPCs for operations that must not
   * be left half-done, and this one is merely untidy if it is.
   */
  async function reassignProducts(fromSupplierId: string, toSupplierId: string): Promise<number> {
    if (fromSupplierId === toSupplierId) return 0

    const moved = await runMutation(
      () =>
        supabase
          .from('products')
          .update({ supplier_id: toSupplierId })
          .eq('supplier_id', fromSupplierId)
          .select('id'),
      'Could not move the products to the other supplier.'
    )
    return moved?.length ?? 0
  }

  /**
   * Deleting a supplier still referenced by a product fails at the database —
   * the foreign key is ON DELETE RESTRICT, so the products keep their supplier
   * rather than silently losing it. The error message surfaces as-is.
   *
   * The screen checks the product count first and offers to move them, so this
   * error is the backstop rather than the normal path: it fires when the count
   * on screen has gone stale, which is the case where failing is right.
   */
  async function deleteSupplier(id: string): Promise<void> {
    await runMutation(
      () => supabase.from('suppliers').delete().eq('id', id),
      'Could not delete the supplier.'
    )
    await refresh()
  }

  return {
    suppliers,
    status,
    error,
    refresh,
    createSupplier,
    updateSupplier,
    reassignProducts,
    deleteSupplier
  }
}
