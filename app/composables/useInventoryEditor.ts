import type { Product } from './useProducts'
import {
  enqueueEdit,
  splitBatch,
  shouldFlush,
  runWithConcurrency,
  DEFAULT_FLUSH_POLICY,
  type EditField,
  type PendingEdit
} from '~/utils/editQueue'

/**
 * Inline editing of the three numbers the manager changes most: on-hand stock,
 * and the two par levels.
 *
 * The shape of this is set by the weekly count. Roughly sixty numbers get typed
 * in sequence while walking the shelves, which rules out a request per edit —
 * and rules out holding everything until the end, because a browser closed
 * mid-count would take the lot with it. Edits collect in a queue and are sent
 * in batches: when typing pauses, when the batch fills, or after a couple of
 * seconds of continuous entry, whichever comes first.
 *
 * Stock goes through apply_count, which writes the DIFFERENCE against the
 * ledger — the whole batch as one atomic call. Par levels are ordinary column
 * updates. Nothing here ever writes products.current_stock.
 */

export type RowStatus = 'pending' | 'saving' | 'saved' | 'failed'

interface RowState {
  status: RowStatus
  message?: string
}

type Overrides = Record<string, Partial<Record<EditField, number | null>>>

export const useInventoryEditor = () => {
  const { updateProduct, applyLocalChange } = useProducts()
  const { applyCount } = useInventory()

  const policy = DEFAULT_FLUSH_POLICY

  const queue = ref<PendingEdit[]>([])
  /** Edits that failed, kept verbatim so a retry sends exactly what was typed. */
  const failed = ref<PendingEdit[]>([])

  /**
   * What the user typed, shown in place of the stored value.
   *
   * Held separately from the fetched list so the badge and the low-stock tint
   * move the instant a number changes, rather than after a round trip.
   */
  const overrides = ref<Overrides>({})
  const rowStates = ref<Record<string, RowState>>({})

  const flushing = ref(false)

  let firstEditAt: number | null = null
  let lastEditAt: number | null = null
  let ticker: ReturnType<typeof setInterval> | null = null

  // --- state helpers --------------------------------------------------------

  function setRowState(productId: string, status: RowStatus, message?: string) {
    rowStates.value = { ...rowStates.value, [productId]: { status, message } }
  }

  /** Rebuilt rather than mutated, so the ref sees a new object and re-renders. */
  function omit<T>(source: Record<string, T>, key: string): Record<string, T> {
    return Object.fromEntries(Object.entries(source).filter(([k]) => k !== key))
  }

  function clearRowState(productId: string) {
    rowStates.value = omit(rowStates.value, productId)
  }

  /**
   * Moves a saved value out of the overrides and into the cached product list.
   *
   * The override is only ever a temporary overlay for something not yet
   * written. Once the write lands, the cache becomes the truth — which is what
   * makes the value survive leaving the page, since the overrides belong to
   * this component instance and the cache does not.
   *
   * The override is kept if a newer edit to the same field is already waiting,
   * because dropping it would flash the just-saved number over the one she has
   * since typed.
   */
  function settleField(productId: string, field: EditField, value: number | null) {
    applyLocalChange(productId, { [field]: value } as Partial<Product>)

    const supersededByNewerEdit = queue.value.some(
      (edit) => edit.productId === productId && edit.field === field
    )
    if (supersededByNewerEdit) return

    const override = overrides.value[productId]
    if (!override) return

    const remaining = omit(override as Record<string, number | null>, field)
    const withoutProduct = omit(overrides.value, productId)
    overrides.value = Object.keys(remaining).length
      ? { ...withoutProduct, [productId]: remaining }
      : withoutProduct
  }

  function setOverride(productId: string, field: EditField, value: number | null) {
    overrides.value = {
      ...overrides.value,
      [productId]: { ...(overrides.value[productId] ?? {}), [field]: value }
    }
  }

  /** The product as the user currently sees it: stored values with their edits laid over. */
  function merged(product: Product): Product {
    const override = overrides.value[product.id]
    if (!override) return product
    return { ...product, ...override } as Product
  }

  function valueFor(product: Product, field: EditField): number | null {
    const override = overrides.value[product.id]
    if (override && field in override) return override[field] ?? null
    return product[field] as number | null
  }

  function statusFor(productId: string): RowState | null {
    return rowStates.value[productId] ?? null
  }

  // --- committing -----------------------------------------------------------

  /**
   * Records an edit. Called on blur or Enter, never per keystroke — a number
   * being typed passes through states like "1" on the way to "12", and saving
   * those would write stock levels the user never meant.
   */
  function commit(product: Product, field: EditField, value: number | null) {
    const current = valueFor(product, field)
    // Re-committing the same number on the way past should not queue anything;
    // tabbing through a shelf that has not changed is a normal thing to do.
    if (current === value && statusFor(product.id)?.status !== 'failed') return

    setOverride(product.id, field, value)
    queue.value = enqueueEdit(queue.value, { productId: product.id, field, value })
    setRowState(product.id, 'pending')

    const now = Date.now()
    firstEditAt ??= now
    lastEditAt = now

    startTicker()
  }

  /** Drops an in-progress edit and puts the stored value back. */
  function cancel(product: Product, field: EditField) {
    const override = overrides.value[product.id]
    if (!override || !(field in override)) return

    // Only this field reverts; the product's other pending edit stays put.
    const withoutField = omit(override as Record<string, number | null>, field)
    const withoutProduct = omit(overrides.value, product.id)

    overrides.value = Object.keys(withoutField).length
      ? { ...withoutProduct, [product.id]: withoutField }
      : withoutProduct

    queue.value = queue.value.filter((q) => !(q.productId === product.id && q.field === field))
    if (!queue.value.some((q) => q.productId === product.id)) clearRowState(product.id)
  }

  // --- flushing -------------------------------------------------------------

  function startTicker() {
    if (ticker !== null || !import.meta.client) return
    // Polls the same decision function the tests cover, rather than
    // re-implementing the policy in a pair of timers that could drift from it.
    ticker = setInterval(() => {
      const now = Date.now()
      const decision = shouldFlush(
        {
          queueSize: queue.value.length,
          msSinceLastEdit: lastEditAt === null ? 0 : now - lastEditAt,
          msSinceFirstEdit: firstEditAt === null ? 0 : now - firstEditAt
        },
        policy
      )
      if (decision.flush) void flush()
      else if (queue.value.length === 0) stopTicker()
    }, 150)
  }

  function stopTicker() {
    if (ticker !== null) {
      clearInterval(ticker)
      ticker = null
    }
  }

  function messageFrom(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback
  }

  /** Sends everything waiting. Safe to call at any time; a no-op when idle. */
  async function flush(): Promise<void> {
    if (flushing.value || queue.value.length === 0) return

    const batch = queue.value
    queue.value = []
    firstEditAt = null
    flushing.value = true

    const { counts, parUpdates, rejected } = splitBatch(batch)

    // Rejected edits keep their typed value on screen and are marked failed, so
    // nothing the user entered disappears without being accounted for.
    for (const { edit, reason } of rejected) {
      setRowState(edit.productId, 'failed', reason)
      failed.value = [...failed.value, edit]
    }

    for (const count of counts) setRowState(count.product_id, 'saving')
    for (const update of parUpdates) setRowState(update.productId, 'saving')

    try {
      if (counts.length) {
        try {
          await applyCount(counts, { refetch: false })
          for (const count of counts) {
            settleField(count.product_id, 'current_stock', count.counted_qty)
            setRowState(count.product_id, 'saved')
          }
        } catch (error) {
          // apply_count is atomic, so a failure means none of these landed.
          const message = messageFrom(error, 'Could not save these counts.')
          const stockEdits = batch.filter(
            (e) => e.field === 'current_stock' && counts.some((c) => c.product_id === e.productId)
          )
          for (const edit of stockEdits) setRowState(edit.productId, 'failed', message)
          failed.value = [...failed.value, ...stockEdits]
        }
      }

      if (parUpdates.length) {
        const results = await runWithConcurrency(parUpdates, 4, (update) =>
          updateProduct(update.productId, update.patch, { refetch: false })
        )
        for (const result of results) {
          if (result.ok) {
            for (const [field, value] of Object.entries(result.item.patch)) {
              settleField(result.item.productId, field as EditField, value ?? null)
            }
            setRowState(result.item.productId, 'saved')
            continue
          }
          const message = messageFrom(result.error, 'Could not save these par levels.')
          setRowState(result.item.productId, 'failed', message)
          failed.value = [
            ...failed.value,
            ...batch.filter(
              (e) => e.productId === result.item.productId && e.field !== 'current_stock'
            )
          ]
        }
      }
    } finally {
      flushing.value = false
    }

    if (queue.value.length === 0) stopTicker()
  }

  /** Re-queues everything that failed. The typed values were never discarded. */
  function retryFailed() {
    if (!failed.value.length) return
    let next = queue.value
    for (const edit of failed.value) {
      next = enqueueEdit(next, edit)
      setRowState(edit.productId, 'pending')
    }
    queue.value = next
    failed.value = []

    const now = Date.now()
    firstEditAt ??= now
    lastEditAt = now
    startTicker()
    void flush()
  }

  // --- lifecycle ------------------------------------------------------------

  const unsavedCount = computed(() => queue.value.length + failed.value.length)
  const failedCount = computed(() => failed.value.length)
  const isSaving = computed(() => flushing.value)

  if (import.meta.client) {
    const warnOnLeave = (event: BeforeUnloadEvent) => {
      if (unsavedCount.value === 0) return
      event.preventDefault()
      // Counting is slow work done on foot; losing it to a stray Cmd-W is worth
      // one interruption.
      event.returnValue = ''
    }
    onMounted(() => window.addEventListener('beforeunload', warnOnLeave))
    onBeforeUnmount(() => {
      window.removeEventListener('beforeunload', warnOnLeave)
      stopTicker()
      // Leaving the page is a commit point: send whatever is waiting.
      void flush()
    })
  }

  return {
    merged,
    valueFor,
    statusFor,
    commit,
    cancel,
    flush,
    retryFailed,
    unsavedCount,
    failedCount,
    isSaving
  }
}
