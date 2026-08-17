import { describe, it, expect } from 'vitest'
import {
  enqueueEdit,
  removeEdits,
  splitBatch,
  shouldFlush,
  runWithConcurrency,
  DEFAULT_FLUSH_POLICY,
  type PendingEdit
} from '../../app/utils/editQueue'

const edit = (
  productId: string,
  field: PendingEdit['field'],
  value: number | null
): PendingEdit => ({ productId, field, value })

describe('enqueueEdit', () => {
  it('adds an edit', () => {
    expect(enqueueEdit([], edit('a', 'current_stock', 5))).toHaveLength(1)
  })

  it('replaces an earlier edit to the same field', () => {
    // Typing 7 then correcting to 9 must send 9, once.
    let queue: PendingEdit[] = []
    queue = enqueueEdit(queue, edit('a', 'current_stock', 7))
    queue = enqueueEdit(queue, edit('a', 'current_stock', 9))
    expect(queue).toHaveLength(1)
    expect(queue[0]!.value).toBe(9)
  })

  it('keeps different fields on the same product separate', () => {
    let queue: PendingEdit[] = []
    queue = enqueueEdit(queue, edit('a', 'par_min', 2))
    queue = enqueueEdit(queue, edit('a', 'par_max', 8))
    expect(queue).toHaveLength(2)
  })

  it('keeps the same field on different products separate', () => {
    let queue: PendingEdit[] = []
    queue = enqueueEdit(queue, edit('a', 'current_stock', 1))
    queue = enqueueEdit(queue, edit('b', 'current_stock', 2))
    expect(queue).toHaveLength(2)
  })

  it('preserves the latest edit at the end', () => {
    let queue: PendingEdit[] = []
    queue = enqueueEdit(queue, edit('a', 'current_stock', 1))
    queue = enqueueEdit(queue, edit('b', 'current_stock', 2))
    queue = enqueueEdit(queue, edit('a', 'current_stock', 3))
    expect(queue.map((q) => q.productId)).toEqual(['b', 'a'])
  })
})

describe('removeEdits', () => {
  it('drops every edit for the given products', () => {
    const queue = [
      edit('a', 'current_stock', 1),
      edit('a', 'par_min', 2),
      edit('b', 'current_stock', 3)
    ]
    expect(removeEdits(queue, ['a'])).toEqual([edit('b', 'current_stock', 3)])
  })
})

describe('splitBatch', () => {
  it('routes stock to counts and pars to patches', () => {
    const { counts, parUpdates } = splitBatch([
      edit('a', 'current_stock', 7),
      edit('b', 'par_min', 3)
    ])
    expect(counts).toEqual([{ product_id: 'a', counted_qty: 7 }])
    expect(parUpdates).toEqual([{ productId: 'b', patch: { par_min: 3 } }])
  })

  it('collapses both par fields into one patch', () => {
    // Filling in a min and a max is one request, not two.
    const { parUpdates } = splitBatch([edit('a', 'par_min', 2), edit('a', 'par_max', 10)])
    expect(parUpdates).toEqual([{ productId: 'a', patch: { par_min: 2, par_max: 10 } }])
  })

  it('never names a product twice in the counts payload', () => {
    // apply_count rejects duplicates outright, so this is the property that
    // keeps a whole batch from failing.
    let queue: PendingEdit[] = []
    for (const value of [1, 2, 3, 4]) queue = enqueueEdit(queue, edit('a', 'current_stock', value))
    const { counts } = splitBatch(queue)
    expect(counts).toEqual([{ product_id: 'a', counted_qty: 4 }])
  })

  it('allows clearing a par level', () => {
    // "This product has no reorder point" is a real state worth expressing.
    const { parUpdates, rejected } = splitBatch([edit('a', 'par_min', null)])
    expect(parUpdates).toEqual([{ productId: 'a', patch: { par_min: null } }])
    expect(rejected).toEqual([])
  })

  it('rejects a blank stock cell rather than guessing', () => {
    // Blank could mean zero or unknown, and those are different claims.
    const { counts, rejected } = splitBatch([edit('a', 'current_stock', null)])
    expect(counts).toEqual([])
    expect(rejected).toHaveLength(1)
    expect(rejected[0]!.reason).toMatch(/enter a number/i)
  })

  it('rejects negative stock', () => {
    const { counts, rejected } = splitBatch([edit('a', 'current_stock', -1)])
    expect(counts).toEqual([])
    expect(rejected[0]!.reason).toMatch(/less than nothing/i)
  })

  it('rejects a negative par', () => {
    const { parUpdates, rejected } = splitBatch([edit('a', 'par_min', -5)])
    expect(parUpdates).toEqual([])
    expect(rejected[0]!.reason).toMatch(/cannot be negative/i)
  })

  it('accepts zero stock', () => {
    // An empty shelf is a normal count, not an error.
    const { counts, rejected } = splitBatch([edit('a', 'current_stock', 0)])
    expect(counts).toEqual([{ product_id: 'a', counted_qty: 0 }])
    expect(rejected).toEqual([])
  })

  it('accepts a fractional count', () => {
    const { counts } = splitBatch([edit('a', 'current_stock', 0.25)])
    expect(counts[0]!.counted_qty).toBe(0.25)
  })

  it('lets good edits through alongside a rejected one', () => {
    const { counts, rejected } = splitBatch([
      edit('a', 'current_stock', 5),
      edit('b', 'current_stock', null)
    ])
    expect(counts).toEqual([{ product_id: 'a', counted_qty: 5 }])
    expect(rejected).toHaveLength(1)
  })
})

describe('shouldFlush', () => {
  const base = { queueSize: 1, msSinceLastEdit: 0, msSinceFirstEdit: 0 }

  it('does nothing with an empty queue', () => {
    expect(shouldFlush({ ...base, queueSize: 0 }).flush).toBe(false)
  })

  it('waits while the user is still typing', () => {
    expect(shouldFlush({ ...base, msSinceLastEdit: 200, msSinceFirstEdit: 200 }).flush).toBe(false)
  })

  it('sends once typing pauses', () => {
    const decision = shouldFlush({ ...base, msSinceLastEdit: 900, msSinceFirstEdit: 900 })
    expect(decision).toEqual({ flush: true, reason: 'idle' })
  })

  it('sends when the batch fills, however fast the typing', () => {
    const decision = shouldFlush({ ...base, queueSize: DEFAULT_FLUSH_POLICY.maxBatch })
    expect(decision).toEqual({ flush: true, reason: 'size' })
  })

  it('sends during continuous typing once maxWait passes', () => {
    // The case a plain debounce gets wrong: someone counting steadily would
    // otherwise have nothing saved until they stopped.
    const decision = shouldFlush({ queueSize: 3, msSinceLastEdit: 100, msSinceFirstEdit: 3000 })
    expect(decision).toEqual({ flush: true, reason: 'maxWait' })
  })

  it('prefers the size trigger when several apply', () => {
    const decision = shouldFlush({ queueSize: 40, msSinceLastEdit: 5000, msSinceFirstEdit: 9000 })
    expect(decision.reason).toBe('size')
  })
})

describe('runWithConcurrency', () => {
  it('runs every task and keeps the order of results', async () => {
    const results = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => n * 2)
    expect(results.map((r) => (r.ok ? r.value : null))).toEqual([2, 4, 6, 8, 10])
  })

  it('never exceeds the limit', async () => {
    let active = 0
    let peak = 0
    await runWithConcurrency(
      Array.from({ length: 20 }, (_, i) => i),
      4,
      async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise((r) => setTimeout(r, 5))
        active--
      }
    )
    expect(peak).toBeLessThanOrEqual(4)
  })

  it('isolates a failure instead of losing the whole run', async () => {
    // One product's par failing must not discard the other fifty-nine.
    const results = await runWithConcurrency([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error('nope')
      return n
    })
    expect(results.map((r) => r.ok)).toEqual([true, false, true])
    expect(results.filter((r) => r.ok)).toHaveLength(2)
  })

  it('handles an empty list', async () => {
    expect(await runWithConcurrency([], 4, async () => 1)).toEqual([])
  })
})
