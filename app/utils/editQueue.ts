/**
 * Queue mechanics for inline editing in the inventory list.
 *
 * Pure and separated from the composable that holds the timers, because this is
 * where a bulk count can go wrong quietly. A weekly count is roughly sixty
 * numbers typed in sequence, and the two failure modes that matter are sending
 * the same product twice in one batch — which apply_count rejects outright —
 * and letting an earlier keystroke overwrite a later correction.
 */

export type EditField = 'current_stock' | 'par_min' | 'par_max'

export interface PendingEdit {
  productId: string
  field: EditField
  /** null clears the field. Only ever valid for par levels — see splitBatch. */
  value: number | null
}

/**
 * Adds an edit, replacing any earlier one for the same product and field.
 *
 * Replacing rather than appending is what makes a batch safe to send:
 * apply_count refuses a payload naming the same product twice, and even if it
 * did not, "7 then 9" must land as 9 rather than as whichever the server
 * happened to process last.
 */
export function enqueueEdit(queue: PendingEdit[], edit: PendingEdit): PendingEdit[] {
  const next = queue.filter((q) => !(q.productId === edit.productId && q.field === edit.field))
  next.push(edit)
  return next
}

export function removeEdits(queue: PendingEdit[], productIds: string[]): PendingEdit[] {
  const drop = new Set(productIds)
  return queue.filter((q) => !drop.has(q.productId))
}

export interface StockCount {
  product_id: string
  counted_qty: number
}

export interface ParUpdate {
  productId: string
  patch: { par_min?: number | null; par_max?: number | null }
}

export interface SplitBatch {
  counts: StockCount[]
  parUpdates: ParUpdate[]
  /** Edits that cannot be sent, with the reason. Kept so nothing vanishes silently. */
  rejected: Array<{ edit: PendingEdit; reason: string }>
}

/**
 * Splits a queue into the two things the database actually accepts: one
 * apply_count call carrying every stock figure, and one patch per product
 * carrying its par levels.
 *
 * Both par fields for a product collapse into a single patch, so filling in a
 * minimum and a maximum is one request rather than two.
 *
 * A blank stock cell is rejected rather than guessed at. Clearing a par means
 * "this product has no reorder point", which is a real state; clearing stock
 * would have to mean either zero or unknown, and those are very different
 * claims about a shelf.
 */
export function splitBatch(queue: PendingEdit[]): SplitBatch {
  const counts: StockCount[] = []
  const parByProduct = new Map<string, ParUpdate['patch']>()
  const rejected: SplitBatch['rejected'] = []

  for (const edit of queue) {
    if (edit.field === 'current_stock') {
      if (edit.value === null || !Number.isFinite(edit.value)) {
        rejected.push({
          edit,
          reason: 'Enter a number for the count, or press Escape to leave it unchanged.'
        })
        continue
      }
      if (edit.value < 0) {
        rejected.push({ edit, reason: 'A shelf cannot hold less than nothing.' })
        continue
      }
      counts.push({ product_id: edit.productId, counted_qty: edit.value })
      continue
    }

    if (edit.value !== null && (!Number.isFinite(edit.value) || edit.value < 0)) {
      rejected.push({ edit, reason: 'Par levels cannot be negative.' })
      continue
    }

    const patch = parByProduct.get(edit.productId) ?? {}
    patch[edit.field] = edit.value
    parByProduct.set(edit.productId, patch)
  }

  return {
    counts,
    parUpdates: [...parByProduct].map(([productId, patch]) => ({ productId, patch })),
    rejected
  }
}

export interface FlushWindow {
  queueSize: number
  /** Milliseconds since the most recent edit was committed. */
  msSinceLastEdit: number
  /** Milliseconds since the oldest un-flushed edit was committed. */
  msSinceFirstEdit: number
}

export interface FlushPolicy {
  /** Send once this many edits are waiting, however fast they are arriving. */
  maxBatch: number
  /** Send after this long with no typing — the natural pause between shelves. */
  idleMs: number
  /** Send regardless after this long, so continuous typing still saves as it goes. */
  maxWaitMs: number
}

export const DEFAULT_FLUSH_POLICY: FlushPolicy = {
  maxBatch: 25,
  idleMs: 800,
  maxWaitMs: 2500
}

/**
 * Whether a waiting queue should be sent now.
 *
 * Three triggers rather than a plain debounce. A debounce alone would hold
 * every edit until the user stopped typing, so a manager counting steadily
 * through sixty products would see nothing saved — and lose the lot — until she
 * paused. maxWait bounds that; maxBatch bounds how much any single failure can
 * put at risk.
 */
export function shouldFlush(
  window: FlushWindow,
  policy: FlushPolicy = DEFAULT_FLUSH_POLICY
): { flush: boolean; reason: 'size' | 'idle' | 'maxWait' | null } {
  if (window.queueSize === 0) return { flush: false, reason: null }
  if (window.queueSize >= policy.maxBatch) return { flush: true, reason: 'size' }
  if (window.msSinceFirstEdit >= policy.maxWaitMs) return { flush: true, reason: 'maxWait' }
  if (window.msSinceLastEdit >= policy.idleMs) return { flush: true, reason: 'idle' }
  return { flush: false, reason: null }
}

/**
 * Runs tasks with a ceiling on how many are in flight.
 *
 * Par updates are one request per product, so filling in par levels down a
 * column could otherwise open dozens of connections at once and have the
 * browser queue them anyway.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<Array<{ item: T; ok: true; value: R } | { item: T; ok: false; error: unknown }>> {
  const results: Array<{ item: T; ok: true; value: R } | { item: T; ok: false; error: unknown }> =
    new Array(items.length)
  let cursor = 0

  async function worker() {
    while (cursor < items.length) {
      const index = cursor++
      const item = items[index]!
      try {
        results[index] = { item, ok: true, value: await task(item) }
      } catch (error) {
        results[index] = { item, ok: false, error }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
