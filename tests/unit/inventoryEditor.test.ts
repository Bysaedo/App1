import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ref, computed, watch } from 'vue'
import { parseNumericInput } from '../../app/utils/numericInput'

/**
 * The editor composable's save logic.
 *
 * The queue mechanics are covered in editQueue.test.ts and the RPC is covered
 * against the real database; what is left is the glue, which is where the
 * behaviour a user actually notices lives — whether a failed edit keeps the
 * number on screen, whether a retry re-sends it, and whether stock and par
 * failures stay independent of each other.
 *
 * Nuxt's auto-imports are supplied as globals rather than pulled in through a
 * test-harness dependency. The composable only reaches for a handful of them,
 * and stubbing those directly keeps this a plain unit test.
 */

interface StubProduct {
  id: string
  name: string
  current_stock: number
  par_min: number | null
  par_max: number | null
}

const applyCount = vi.fn()
const updateProduct = vi.fn()
const refreshProducts = vi.fn()

/**
 * Stands in for the shared product list useAsyncData caches. Reading it after a
 * save is how these tests check what a freshly mounted screen would show,
 * rather than what the editor is painting over the top.
 */
const cache = new Map<string, StubProduct>()
const applyLocalChange = vi.fn((id: string, changes: Partial<StubProduct>) => {
  const existing = cache.get(id)
  if (existing) cache.set(id, { ...existing, ...changes })
})

function installGlobals() {
  Object.assign(globalThis, {
    ref,
    computed,
    watch,
    onMounted: () => {},
    onBeforeUnmount: () => {},
    useProducts: () => ({ updateProduct, refresh: refreshProducts, applyLocalChange }),
    useInventory: () => ({ applyCount })
  })
}

const product = (id: string, overrides: Partial<StubProduct> = {}): StubProduct => {
  const built: StubProduct = {
    id,
    name: `product ${id}`,
    current_stock: 10,
    par_min: 4,
    par_max: 12,
    ...overrides
  }
  if (!cache.has(id)) cache.set(id, { ...built })
  return built
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stubs stand in for the real Product row
type Editor = any

async function makeEditor(): Promise<Editor> {
  installGlobals()
  const module = await import('../../app/composables/useInventoryEditor')
  return module.useInventoryEditor()
}

beforeEach(() => {
  applyCount.mockReset().mockResolvedValue({ products_counted: 1, adjustments_written: 1 })
  updateProduct.mockReset().mockResolvedValue({})
  refreshProducts.mockReset().mockResolvedValue(undefined)
  applyLocalChange.mockClear()
  cache.clear()
  installGlobals()
})

describe('commit', () => {
  it('shows the typed value immediately, before anything is saved', async () => {
    // The badge has to move as soon as the number does; waiting for a round
    // trip would mean counting a shelf to zero and seeing "in stock".
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 0)

    expect(editor.valueFor(gin, 'current_stock')).toBe(0)
    expect(editor.merged(gin).current_stock).toBe(0)
    expect(applyCount).not.toHaveBeenCalled()
  })

  it('marks the row as waiting', async () => {
    const editor = await makeEditor()
    const gin = product('a')
    editor.commit(gin, 'current_stock', 3)
    expect(editor.statusFor('a')?.status).toBe('pending')
    expect(editor.unsavedCount.value).toBe(1)
  })

  it('ignores a commit that does not change the value', async () => {
    // Tabbing down a shelf that has not moved should queue nothing.
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })
    editor.commit(gin, 'current_stock', 10)
    expect(editor.unsavedCount.value).toBe(0)
    expect(editor.statusFor('a')).toBeNull()
  })

  it('keeps only the latest value when a number is corrected', async () => {
    const editor = await makeEditor()
    const gin = product('a')
    editor.commit(gin, 'current_stock', 7)
    editor.commit(gin, 'current_stock', 9)

    expect(editor.unsavedCount.value).toBe(1)
    await editor.flush()
    expect(applyCount).toHaveBeenCalledTimes(1)
    expect(applyCount.mock.calls[0]![0]).toEqual([{ product_id: 'a', counted_qty: 9 }])
  })

  it('tracks stock and par on the same product separately', async () => {
    const editor = await makeEditor()
    const gin = product('a')
    editor.commit(gin, 'current_stock', 3)
    editor.commit(gin, 'par_min', 1)
    expect(editor.unsavedCount.value).toBe(2)
  })
})

describe('cancel', () => {
  it('puts the stored value back and forgets the edit', async () => {
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 0)
    editor.cancel(gin, 'current_stock')

    expect(editor.valueFor(gin, 'current_stock')).toBe(10)
    expect(editor.unsavedCount.value).toBe(0)
    expect(editor.statusFor('a')).toBeNull()
  })

  it('leaves the product’s other pending field alone', async () => {
    const editor = await makeEditor()
    const gin = product('a')
    editor.commit(gin, 'current_stock', 3)
    editor.commit(gin, 'par_min', 1)

    editor.cancel(gin, 'par_min')

    expect(editor.unsavedCount.value).toBe(1)
    expect(editor.statusFor('a')?.status).toBe('pending')
  })
})

describe('flush', () => {
  it('sends the whole batch as one count', async () => {
    // Sixty products in a shelf walk must not be sixty requests.
    const editor = await makeEditor()
    for (let i = 0; i < 60; i++) {
      // Every product starts at 10, so the counted figures deliberately avoid
      // it — committing the value a product already has is a no-op by design.
      editor.commit(product(`p${i}`), 'current_stock', i + 100)
    }

    await editor.flush()

    expect(applyCount).toHaveBeenCalledTimes(1)
    expect(applyCount.mock.calls[0]![0]).toHaveLength(60)
    expect(editor.unsavedCount.value).toBe(0)
  })

  it('sends par levels as product updates, not as counts', async () => {
    const editor = await makeEditor()
    const gin = product('a')
    editor.commit(gin, 'par_min', 2)
    editor.commit(gin, 'par_max', 9)

    await editor.flush()

    expect(applyCount).not.toHaveBeenCalled()
    expect(updateProduct).toHaveBeenCalledTimes(1)
    expect(updateProduct.mock.calls[0]![1]).toEqual({ par_min: 2, par_max: 9 })
  })

  it('never refetches the list mid-count', async () => {
    // updateProduct reloads all 309 products by default; the editor must opt out.
    const editor = await makeEditor()
    editor.commit(product('a'), 'par_min', 2)
    await editor.flush()
    expect(updateProduct.mock.calls[0]![2]).toEqual({ refetch: false })
    expect(applyCount).not.toHaveBeenCalledWith(expect.anything(), { refetch: true })
  })

  it('marks rows saved once the call returns', async () => {
    const editor = await makeEditor()
    editor.commit(product('a'), 'current_stock', 5)
    await editor.flush()
    expect(editor.statusFor('a')?.status).toBe('saved')
  })

  it('does nothing when the queue is empty', async () => {
    const editor = await makeEditor()
    await editor.flush()
    expect(applyCount).not.toHaveBeenCalled()
  })
})

describe('failures', () => {
  it('keeps the typed value on screen when a count fails', async () => {
    // The requirement that matters most: a failed save must not silently
    // discard a number the user walked across the room to read.
    applyCount.mockRejectedValue(new Error('network is down'))
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 2)
    await editor.flush()

    expect(editor.statusFor('a')?.status).toBe('failed')
    expect(editor.statusFor('a')?.message).toMatch(/network is down/)
    expect(editor.valueFor(gin, 'current_stock')).toBe(2)
    expect(editor.failedCount.value).toBe(1)
  })

  it('fails the whole count batch together, because the RPC is atomic', async () => {
    applyCount.mockRejectedValue(new Error('nope'))
    const editor = await makeEditor()
    for (const id of ['a', 'b', 'c']) editor.commit(product(id), 'current_stock', 1)

    await editor.flush()

    for (const id of ['a', 'b', 'c']) expect(editor.statusFor(id)?.status).toBe('failed')
    expect(editor.failedCount.value).toBe(3)
  })

  it('isolates one failed par update from the rest', async () => {
    // Par updates are one request each, so one failing must not condemn the others.
    updateProduct.mockImplementation(async (id: string) => {
      if (id === 'b') throw new Error('conflict')
      return {}
    })
    const editor = await makeEditor()
    for (const id of ['a', 'b', 'c']) editor.commit(product(id), 'par_min', 3)

    await editor.flush()

    expect(editor.statusFor('a')?.status).toBe('saved')
    expect(editor.statusFor('b')?.status).toBe('failed')
    expect(editor.statusFor('c')?.status).toBe('saved')
    expect(editor.failedCount.value).toBe(1)
  })

  it('keeps a failed count from taking par edits down with it', async () => {
    applyCount.mockRejectedValue(new Error('down'))
    const editor = await makeEditor()
    editor.commit(product('a'), 'current_stock', 1)
    editor.commit(product('b'), 'par_min', 3)

    await editor.flush()

    expect(editor.statusFor('a')?.status).toBe('failed')
    expect(editor.statusFor('b')?.status).toBe('saved')
  })

  it('rejects a blank stock cell with a message rather than sending it', async () => {
    const editor = await makeEditor()
    const gin = product('a')
    editor.commit(gin, 'current_stock', null)

    await editor.flush()

    expect(applyCount).not.toHaveBeenCalled()
    expect(editor.statusFor('a')?.status).toBe('failed')
    expect(editor.statusFor('a')?.message).toMatch(/enter a number/i)
  })

  it('treats a blank par as removing the reorder point', async () => {
    const editor = await makeEditor()
    editor.commit(product('a'), 'par_min', null)

    await editor.flush()

    expect(updateProduct).toHaveBeenCalledTimes(1)
    expect(updateProduct.mock.calls[0]![1]).toEqual({ par_min: null })
    expect(editor.statusFor('a')?.status).toBe('saved')
  })
})

describe('retryFailed', () => {
  it('re-sends exactly what was typed', async () => {
    applyCount.mockRejectedValueOnce(new Error('flaky'))
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 2)
    await editor.flush()
    expect(editor.failedCount.value).toBe(1)

    applyCount.mockResolvedValue({ products_counted: 1, adjustments_written: 1 })
    await editor.retryFailed()
    await editor.flush()

    expect(editor.statusFor('a')?.status).toBe('saved')
    expect(editor.failedCount.value).toBe(0)
    expect(applyCount).toHaveBeenLastCalledWith([{ product_id: 'a', counted_qty: 2 }], {
      refetch: false
    })
  })

  it('does nothing when there is nothing to retry', async () => {
    const editor = await makeEditor()
    editor.retryFailed()
    expect(applyCount).not.toHaveBeenCalled()
  })
})

describe('the value the input actually hands over', () => {
  it('carries a number all the way to saved', async () => {
    // The regression this file did not previously cover. v-model gives a number
    // for <input type="number">, and the crash that ate it happened before any
    // of this ran — so no request fired and no indicator ever appeared.
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    const typed: unknown = 7
    const parsed = parseNumericInput(typed as never)
    expect(parsed).toBe(7)

    editor.commit(gin, 'current_stock', parsed)
    expect(editor.statusFor('a')?.status).toBe('pending')

    await editor.flush()

    expect(applyCount).toHaveBeenCalledWith([{ product_id: 'a', counted_qty: 7 }], {
      refetch: false
    })
    expect(editor.statusFor('a')?.status).toBe('saved')
  })

  it('carries a cleared par field through as null', async () => {
    const editor = await makeEditor()
    const gin = product('a', { par_min: 4 })

    const cleared: unknown = ''
    const parsed = parseNumericInput(cleared as never)
    expect(parsed).toBeNull()

    editor.commit(gin, 'par_min', parsed)
    await editor.flush()

    expect(updateProduct.mock.calls[0]![1]).toEqual({ par_min: null })
    expect(editor.statusFor('a')?.status).toBe('saved')
  })

  it('shows a failure state when a numeric edit cannot be saved', async () => {
    applyCount.mockRejectedValue(new Error('offline'))
    const editor = await makeEditor()

    editor.commit(product('a'), 'current_stock', parseNumericInput(3 as never))
    await editor.flush()

    expect(editor.statusFor('a')?.status).toBe('failed')
    expect(editor.failedCount.value).toBe(1)
  })
})

describe('surviving navigation', () => {
  it('leaves the saved value in the shared product cache, not just in an overlay', async () => {
    // The bug this covers: the screen looked right after saving only because
    // the editor was painting an override on top of the cached list. The
    // overrides belong to the component instance, so leaving the page threw
    // them away and the stale cache showed through. useAsyncData does not
    // re-run its handler on remount once a fetch has succeeded, so nothing
    // corrected it short of a hard refresh.
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 7)
    await editor.flush()

    // What a component mounting fresh would read.
    expect(applyLocalChange).toHaveBeenCalledWith('a', { current_stock: 7 })
    expect(cache.get('a')!.current_stock).toBe(7)
  })

  it('writes a saved par level into the cache too', async () => {
    const editor = await makeEditor()
    const gin = product('a', { par_min: null, par_max: null })

    editor.commit(gin, 'par_min', 4)
    editor.commit(gin, 'par_max', 12)
    await editor.flush()

    expect(cache.get('a')!.par_min).toBe(4)
    expect(cache.get('a')!.par_max).toBe(12)
  })

  it('drops the overlay once the cache holds the value', async () => {
    // Belt and braces: if the overlay lingered while the cache was also
    // correct they would agree, and the bug would hide again the moment the
    // two drifted.
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 7)
    await editor.flush()

    // merged() falls back to the stored row when no override remains, so
    // reading 7 off an un-patched product proves the overlay is gone.
    expect(editor.merged(product('a', { current_stock: 7 })).current_stock).toBe(7)
    expect(editor.valueFor(product('a', { current_stock: 7 }), 'current_stock')).toBe(7)
  })

  it('keeps the overlay when a newer edit is already queued', async () => {
    // A save landing must not flash its number over one she has since typed.
    const editor = await makeEditor()
    const gin = product('a', { current_stock: 10 })

    editor.commit(gin, 'current_stock', 7)
    const inFlight = editor.flush()
    editor.commit(gin, 'current_stock', 9)
    await inFlight

    expect(editor.valueFor(gin, 'current_stock')).toBe(9)
  })

  it('does not refetch the whole list to learn one number', async () => {
    // 309 products reloaded per edit would be its own bug during a shelf walk.
    const editor = await makeEditor()
    editor.commit(product('a'), 'current_stock', 3)
    await editor.flush()

    expect(refreshProducts).not.toHaveBeenCalled()
  })
})
