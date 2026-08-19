import type { Database } from '~~/types/database.types'

type ProductRow = Database['public']['Tables']['products']['Row']
type ProductInsert = Database['public']['Tables']['products']['Insert']
type ProductUpdate = Database['public']['Tables']['products']['Update']

/**
 * A product with its category and supplier resolved, for list display.
 *
 * The category carries parent_id so the list can filter by top-level area
 * (Drinks / Food / Dry storage) while still grouping by the sub-group a product
 * actually belongs to.
 */
export interface Product extends ProductRow {
  category: { id: string; name: string; parent_id: string | null } | null
  supplier: { id: string; name: string } | null
}

/**
 * Fields a caller may set when creating a product.
 *
 * current_stock is excluded on purpose. Stock is a ledger: the column is a
 * cache the database maintains, and the guard trigger rejects any direct write
 * to it. Leaving it out of the type turns that runtime rejection into a compile
 * error, so the rule is discovered while writing the form rather than while
 * receiving a delivery.
 */
export type ProductInput = Omit<
  ProductInsert,
  'id' | 'organization_id' | 'created_at' | 'current_stock'
>

export type ProductPatch = Omit<
  ProductUpdate,
  'id' | 'organization_id' | 'created_at' | 'current_stock'
>

/**
 * Embedded relations are addressed by constraint name.
 *
 * products reaches categories and suppliers through COMPOSITE foreign keys that
 * include organization_id, and it also has a plain FK to organizations. Naming
 * the constraint leaves PostgREST nothing to guess at, and it keeps working if
 * another path between the same two tables is ever added.
 */
const PRODUCT_SELECT = `
  *,
  category:categories!products_category_fkey(id, name, parent_id),
  supplier:suppliers!products_supplier_fkey(id, name)
` as const

export const useProducts = () => {
  const supabase = useSupabaseClient<Database>()
  const { organizationId } = useOrganization()

  const {
    data: products,
    status,
    error,
    refresh
  } = useEntityList<Product>('products', async () => {
    const { data, error: queryError } = await supabase
      .from('products')
      .select(PRODUCT_SELECT)
      .order('name', { ascending: true })

    if (queryError) throw queryError
    return (data ?? []) as unknown as Product[]
  })

  /** Products at or below their reorder point, computed client-side for badges and counts. */
  const lowStockProducts = computed(() => products.value.filter((p) => needsReorder(p)))

  /** Products with nothing on the shelf. */
  const outOfStockProducts = computed(() => products.value.filter((p) => stockStatus(p) === 'out'))

  /**
   * Writes a change we already know landed into the cached list.
   *
   * useAsyncData only re-runs its handler on mount when the previous fetch did
   * NOT succeed, so once the product list has loaded once it is served from
   * cache for the rest of the session. Saving with `refetch: false` therefore
   * left the cache holding pre-edit values: the screen looked right only
   * because the editor was painting its own overrides on top, and navigating
   * away discarded those and revealed the stale copy underneath.
   *
   * Patching in place rather than refetching, because the caller already knows
   * exactly what changed and refetching 309 products to learn one number is
   * work nobody needs — least of all mid-count.
   */
  function applyLocalChange(id: string, changes: Partial<Product>): void {
    let found = false
    const next = products.value.map((product) => {
      if (product.id !== id) return product
      found = true
      return { ...product, ...changes }
    })
    // A product that is not in the list yet — created in another tab, say —
    // is left alone rather than invented from a partial patch.
    if (found) products.value = next
  }

  function requireOrganization(): string {
    const id = organizationId.value
    if (!id) {
      throw new DataAccessError('No organization is resolved yet, so nothing can be saved.')
    }
    return id
  }

  async function createProduct(input: ProductInput): Promise<Product> {
    const created = await runMutation(
      () =>
        supabase
          .from('products')
          .insert({ ...input, organization_id: requireOrganization() })
          .select(PRODUCT_SELECT)
          .single(),
      'Could not create the product.'
    )
    await refresh()
    return created as unknown as Product
  }

  /**
   * `refetch: false` skips reloading the whole list afterwards.
   *
   * The inline editor needs it: a weekly count is sixty edits, and refetching
   * every product after each one would be sixty full reloads of a 309-row list.
   * It reconciles once when the typing stops instead. Callers that change one
   * product and want the list current — the product form — keep the default.
   */
  async function updateProduct(
    id: string,
    patch: ProductPatch,
    options: { refetch?: boolean } = {}
  ): Promise<Product> {
    const updated = await runMutation(
      () => supabase.from('products').update(patch).eq('id', id).select(PRODUCT_SELECT).single(),
      'Could not update the product.'
    )
    if (options.refetch !== false) await refresh()
    return updated as unknown as Product
  }

  /**
   * Points several products at one supplier in a single statement.
   *
   * The suppliers screen assigns in bulk because most of a shelf comes from the
   * same place, and 271 unassigned products is not a number anyone works
   * through one request at a time.
   *
   * The cache is patched rather than refetched, and the embedded supplier
   * object is patched alongside the id. Everything that groups by vendor — the
   * orders screen especially — reads `product.supplier`, not
   * `product.supplier_id`, so updating only the id would leave a product
   * assigned in the database and still stranded in the "no supplier" group on
   * screen until a reload.
   */
  async function assignProductsToSupplier(
    productIds: readonly string[],
    supplier: { id: string; name: string }
  ): Promise<number> {
    if (!productIds.length) return 0

    const updated = await runMutation(
      () =>
        supabase
          .from('products')
          .update({ supplier_id: supplier.id })
          .in('id', productIds as string[])
          .select('id'),
      'Could not assign those products.'
    )

    for (const id of productIds) {
      applyLocalChange(id, { supplier_id: supplier.id, supplier })
    }
    return updated?.length ?? 0
  }

  /**
   * Deleting a product that has ledger history fails at the database: the
   * foreign key from inventory_transactions is ON DELETE RESTRICT, because an
   * audit trail that can be erased by deleting the product is not an audit
   * trail. Retiring products is a separate concern from deleting them.
   */
  async function deleteProduct(id: string): Promise<void> {
    await runMutation(
      () => supabase.from('products').delete().eq('id', id),
      'Could not delete the product.'
    )
    await refresh()
  }

  return {
    products,
    applyLocalChange,
    assignProductsToSupplier,
    lowStockProducts,
    outOfStockProducts,
    status,
    error,
    refresh,
    createProduct,
    updateProduct,
    deleteProduct
  }
}
