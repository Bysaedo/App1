import type { Database } from '~~/types/database.types'

type TransactionRow = Database['public']['Tables']['inventory_transactions']['Row']

export type InventoryTransaction = Pick<
  TransactionRow,
  'id' | 'product_id' | 'type' | 'quantity' | 'occurred_at' | 'source'
>

/**
 * A ledger row with its product's name, for the activity feed.
 *
 * Joined in the query rather than looked up against the product list, so the
 * feed does not silently go nameless on a screen that has not loaded 309
 * products for its own reasons.
 */
export interface RecentTransaction extends InventoryTransaction {
  product: { name: string } | null
}

/**
 * How far back the activity feed looks.
 *
 * Thirty days rather than a week, so a quiet fortnight still shows what came
 * before it instead of reading as a venue where nothing has ever happened.
 */
const RECENT_WINDOW_DAYS = 30

/** One line of a physical count sheet. */
export interface CountEntry {
  product_id: string
  counted_qty: number
}

export interface ApplyCountResult {
  organization_id: string
  products_counted: number
  adjustments_written: number
}

/**
 * The ledger.
 *
 * Everything here writes inventory_transactions and nothing anywhere updates
 * products.current_stock — that column is a cache the database maintains, and
 * the guard trigger rejects direct writes. Stock changes because a transaction
 * was recorded, never the other way round.
 */
export const useInventory = () => {
  const supabase = useSupabaseClient<Database>()
  const { organizationId } = useOrganization()

  /**
   * Recent ledger activity across the organization.
   *
   * Bounded by a time window rather than a row count. A row cap looks safer but
   * silently lies to anything that groups: a single count of 200 drifted
   * products would fill a 100-row window on its own, and the feed would report
   * "100 products" for a day it could only see half of. A window can only ever
   * drop whole events off the old end, which is what "lately" means anyway.
   *
   * A real audit view over an arbitrary date range is a reporting feature, not
   * connective tissue, and is not this.
   */
  const {
    data: recentTransactions,
    status,
    error,
    refresh
  } = useEntityList<RecentTransaction>('inventory-transactions-recent', async () => {
    const since = new Date(Date.now() - RECENT_WINDOW_DAYS * 86_400_000).toISOString()

    const { data, error: queryError } = await supabase
      .from('inventory_transactions')
      .select(
        'id, product_id, type, quantity, occurred_at, source, product:products!inventory_transactions_product_fkey(name)'
      )
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: false })
      .limit(500)

    if (queryError) throw queryError
    return (data ?? []) as unknown as RecentTransaction[]
  })

  function requireOrganization(): string {
    const id = organizationId.value
    if (!id) {
      throw new DataAccessError('No organization is resolved yet, so nothing can be saved.')
    }
    return id
  }

  /** Full ledger history for one product, newest first. Not cached — it is a drill-down. */
  async function listTransactionsForProduct(productId: string): Promise<InventoryTransaction[]> {
    const rows = await runMutation(
      () =>
        supabase
          .from('inventory_transactions')
          .select('id, product_id, type, quantity, occurred_at, source')
          .eq('product_id', productId)
          .order('occurred_at', { ascending: false }),
      'Could not load the stock history for this product.'
    )
    return rows ?? []
  }

  /**
   * Records a manual correction. The quantity is SIGNED — negative removes
   * stock, positive adds it — because an adjustment is a delta against what the
   * ledger already believes, not a new total.
   *
   * A zero adjustment is rejected: it changes nothing and only adds a row to an
   * audit trail that exists to be read.
   */
  async function recordAdjustment(
    productId: string,
    quantity: number,
    reason?: string
  ): Promise<InventoryTransaction> {
    if (!Number.isFinite(quantity) || quantity === 0) {
      throw new DataAccessError(
        'An adjustment needs a non-zero quantity. Use a negative number to remove stock.'
      )
    }

    const created = await runMutation(
      () =>
        supabase
          .from('inventory_transactions')
          .insert({
            organization_id: requireOrganization(),
            product_id: productId,
            type: 'adjusted',
            quantity,
            source: reason?.trim() || 'manual adjustment'
          })
          .select('id, product_id, type, quantity, occurred_at, source')
          .single(),
      'Could not record the adjustment.'
    )

    await refresh()
    return created
  }

  /**
   * Records stock consumed. Convenience over recordAdjustment: usage is always
   * a reduction, so the caller passes a positive amount and the sign is applied
   * here rather than being one more thing to get backwards.
   */
  async function recordUsage(
    productId: string,
    quantityUsed: number,
    reason?: string
  ): Promise<InventoryTransaction> {
    if (!Number.isFinite(quantityUsed) || quantityUsed <= 0) {
      throw new DataAccessError('Usage must be a positive quantity.')
    }

    const created = await runMutation(
      () =>
        supabase
          .from('inventory_transactions')
          .insert({
            organization_id: requireOrganization(),
            product_id: productId,
            type: 'used',
            quantity: -quantityUsed,
            source: reason?.trim() || 'usage'
          })
          .select('id, product_id, type, quantity, occurred_at, source')
          .single(),
      'Could not record usage.'
    )

    await refresh()
    return created
  }

  /**
   * Applies a physical count via the apply_count RPC.
   *
   * Server-side and atomic because a count spans many products, and the delta
   * for each has to be computed against stock that cannot shift underneath it.
   * Done as client-side reads and writes, a delivery arriving mid-count would
   * be silently counted twice.
   *
   * The caller sends what was ON THE SHELF. The RPC works out the difference
   * against the ledger and writes that — sending the counted quantity as a
   * transaction would add it on top of existing stock instead of reconciling.
   */
  async function applyCount(
    entries: CountEntry[],
    options: { countedAt?: Date; refetch?: boolean } = {}
  ): Promise<ApplyCountResult> {
    if (!entries.length) {
      throw new DataAccessError('A count needs at least one product.')
    }

    const result = await runMutation(
      () =>
        supabase.rpc('apply_count', {
          p_organization_id: requireOrganization(),
          p_counts:
            entries as unknown as Database['public']['Functions']['apply_count']['Args']['p_counts'],
          ...(options.countedAt ? { p_counted_at: options.countedAt.toISOString() } : {})
        }),
      'Could not apply the count.'
    )

    // `refetch: false` for the inline editor, which batches many counts during a
    // shelf walk and reconciles once at the end rather than after each batch.
    if (options.refetch !== false) await refresh()
    return result as unknown as ApplyCountResult
  }

  return {
    recentTransactions,
    status,
    error,
    refresh,
    listTransactionsForProduct,
    recordAdjustment,
    recordUsage,
    applyCount
  }
}
