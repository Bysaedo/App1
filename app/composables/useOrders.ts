import type { Database } from '~~/types/database.types'

type PurchaseOrderRow = Database['public']['Tables']['purchase_orders']['Row']
type PurchaseOrderLineRow = Database['public']['Tables']['purchase_order_lines']['Row']
type SuggestedRow = Database['public']['Functions']['generate_suggested_order']['Returns'][number]

export type PurchaseOrderStatus = 'suggested' | 'placed' | 'received'

export interface PurchaseOrderLine extends PurchaseOrderLineRow {
  product: { name: string; stock_unit: string } | null
}

export interface PurchaseOrder extends PurchaseOrderRow {
  supplier: { id: string; name: string } | null
  lines: PurchaseOrderLine[]
}

export type SuggestedOrderLine = SuggestedRow

/** Suggested lines collected under the supplier they'd be ordered from. */
export interface SuggestedOrderGroup {
  supplier_id: string | null
  supplier_name: string | null
  lines: SuggestedOrderLine[]
}

/** What the caller says actually turned up, per line. */
export interface DeliveryLine {
  line_id: string
  received_qty: number
}

export interface ConfirmDeliveryResult {
  purchase_order_id: string
  lines_confirmed: number
  transactions_written: number
  total_received: number
}

const ORDER_SELECT = `
  *,
  supplier:suppliers!purchase_orders_supplier_fkey(id, name),
  lines:purchase_order_lines!purchase_order_lines_order_fkey(
    *,
    product:products!purchase_order_lines_product_fkey(name, stock_unit)
  )
` as const

export const useOrders = () => {
  const supabase = useSupabaseClient<Database>()
  const { organizationId } = useOrganization()

  const {
    data: orders,
    status,
    error,
    refresh
  } = useEntityList<PurchaseOrder>('purchase-orders', async () => {
    const { data, error: queryError } = await supabase
      .from('purchase_orders')
      .select(ORDER_SELECT)
      .order('created_at', { ascending: false })

    if (queryError) throw queryError
    return (data ?? []) as unknown as PurchaseOrder[]
  })

  function requireOrganization(): string {
    const id = organizationId.value
    if (!id) {
      throw new DataAccessError('No organization is resolved yet, so nothing can be saved.')
    }
    return id
  }

  /**
   * Asks the database what is due for reorder.
   *
   * This READS ONLY. generate_suggested_order is declared STABLE, so PostgreSQL
   * will not let it write even if someone later tries to make it — the app
   * suggests an order and the user places it, per CLAUDE.md's second tenet.
   * Nothing exists in the database until createOrderFromSuggestion is called.
   */
  async function generateSuggestions(): Promise<SuggestedOrderGroup[]> {
    const rows = await runMutation(
      () => supabase.rpc('generate_suggested_order', { p_organization_id: requireOrganization() }),
      'Could not work out what needs ordering.'
    )

    return groupSuggestionsBySupplier(rows ?? [])
  }

  /**
   * Turns the flat RPC result into per-supplier groups.
   *
   * The RPC returns rows already ordered by supplier, so a single pass is
   * enough. Products with no supplier keep a null key and sort last — they
   * still need ordering, the user just hasn't said who from.
   */
  function groupSuggestionsBySupplier(rows: SuggestedOrderLine[]): SuggestedOrderGroup[] {
    const groups: SuggestedOrderGroup[] = []

    for (const row of rows) {
      const last = groups.at(-1)
      if (last && last.supplier_id === row.supplier_id) {
        last.lines.push(row)
        continue
      }
      groups.push({
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        lines: [row]
      })
    }

    return groups
  }

  /**
   * Creates a draft order from a suggestion group. The user's explicit act —
   * nothing here happens automatically.
   *
   * ordered_qty starts equal to suggested_qty so the order is immediately
   * usable, and every line stays editable before it is placed.
   *
   * Two statements rather than an RPC. Unlike receiving a delivery, a failure
   * between them touches no stock: the worst case is an empty draft order the
   * user can delete. It is cleaned up on failure anyway, best-effort.
   */
  async function createOrderFromSuggestion(group: SuggestedOrderGroup): Promise<PurchaseOrder> {
    if (!group.supplier_id) {
      throw new DataAccessError(
        'These products have no supplier yet. Assign one before creating an order.'
      )
    }
    if (!group.lines.length) {
      throw new DataAccessError('An order needs at least one line.')
    }

    const organization_id = requireOrganization()

    const order = await runMutation(
      () =>
        supabase
          .from('purchase_orders')
          .insert({ organization_id, supplier_id: group.supplier_id!, status: 'suggested' })
          .select('id')
          .single(),
      'Could not create the order.'
    )

    try {
      await runMutation(
        () =>
          supabase.from('purchase_order_lines').insert(
            group.lines.map((line) => ({
              organization_id,
              purchase_order_id: order.id,
              product_id: line.product_id,
              suggested_qty: line.suggested_qty,
              ordered_qty: line.suggested_qty
            }))
          ),
        'Could not add the lines to the order.'
      )
    } catch (cause) {
      // Leave no empty order behind. Best-effort: if this also fails the user
      // is left with a visible empty draft, which is untidy but harmless.
      await supabase.from('purchase_orders').delete().eq('id', order.id)
      throw cause
    }

    await refresh()
    return (await getOrder(order.id))!
  }

  async function getOrder(id: string): Promise<PurchaseOrder | null> {
    const row = await runMutation(
      () => supabase.from('purchase_orders').select(ORDER_SELECT).eq('id', id).maybeSingle(),
      'Could not load the order.'
    )
    return (row as unknown as PurchaseOrder) ?? null
  }

  /** Edits a line before the order is placed. The user can always change any quantity. */
  async function updateLineQuantity(lineId: string, orderedQty: number): Promise<void> {
    if (!Number.isFinite(orderedQty) || orderedQty < 0) {
      throw new DataAccessError('An ordered quantity cannot be negative.')
    }

    await runMutation(
      () =>
        supabase.from('purchase_order_lines').update({ ordered_qty: orderedQty }).eq('id', lineId),
      'Could not update the quantity.'
    )
    await refresh()
  }

  /**
   * Marks a draft as placed — the user has sent it to the supplier by phone,
   * email or rep. The app never transmits anything itself.
   */
  async function placeOrder(orderId: string): Promise<void> {
    await runMutation(
      () =>
        supabase
          .from('purchase_orders')
          .update({ status: 'placed' })
          .eq('id', orderId)
          .eq('status', 'suggested'),
      'Could not mark the order as placed.'
    )
    await refresh()
  }

  /**
   * Receives a delivery through the confirm_delivery RPC.
   *
   * Server-side and atomic: it writes one ledger row per line and closes the
   * order, and a connection dropped partway must not leave stock half-credited
   * against an order that still looks open.
   *
   * Every line on the order must be included, including any that arrived empty
   * (send 0). The RPC rejects a partial set rather than assuming the missing
   * ones were not delivered.
   */
  async function confirmDelivery(
    orderId: string,
    lines: DeliveryLine[]
  ): Promise<ConfirmDeliveryResult> {
    const result = await runMutation(
      () =>
        supabase.rpc('confirm_delivery', {
          p_purchase_order_id: orderId,
          p_lines:
            lines as unknown as Database['public']['Functions']['confirm_delivery']['Args']['p_lines']
        }),
      'Could not confirm the delivery.'
    )

    await refresh()
    return result as unknown as ConfirmDeliveryResult
  }

  /** Deletes a draft order. Received orders are history and are not deletable through the app. */
  async function deleteOrder(orderId: string): Promise<void> {
    await runMutation(
      () => supabase.from('purchase_orders').delete().eq('id', orderId).neq('status', 'received'),
      'Could not delete the order.'
    )
    await refresh()
  }

  return {
    orders,
    status,
    error,
    refresh,
    generateSuggestions,
    groupSuggestionsBySupplier,
    createOrderFromSuggestion,
    getOrder,
    updateLineQuantity,
    placeOrder,
    confirmDelivery,
    deleteOrder
  }
}
