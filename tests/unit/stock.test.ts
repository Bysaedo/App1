import { describe, it, expect } from 'vitest'
import {
  stockStatus,
  needsReorder,
  suggestedOrderQuantity,
  type ProductStockFields
} from '../../app/utils/stock'

function product(overrides: Partial<ProductStockFields> = {}): ProductStockFields {
  return { current_stock: 10, par_min: 4, par_max: 12, ...overrides }
}

describe('stockStatus', () => {
  it('is in stock above par_min', () => {
    expect(stockStatus(product({ current_stock: 10, par_min: 4 }))).toBe('in-stock')
  })

  it('is low at exactly par_min', () => {
    expect(stockStatus(product({ current_stock: 4, par_min: 4 }))).toBe('low')
  })

  it('is low below par_min', () => {
    expect(stockStatus(product({ current_stock: 1, par_min: 4 }))).toBe('low')
  })

  it('is out at zero, even with a par_min it is also under', () => {
    // Both "out" and "low" are true here; out is the more urgent and more
    // accurate reading, so it must win.
    expect(stockStatus(product({ current_stock: 0, par_min: 6 }))).toBe('out')
  })

  it('is out when negative', () => {
    // Reachable via an adjustment that corrects an over-count.
    expect(stockStatus(product({ current_stock: -2, par_min: 4 }))).toBe('out')
  })

  it('is in stock when par_min is missing but there is stock', () => {
    expect(stockStatus(product({ current_stock: 3, par_min: null }))).toBe('in-stock')
  })

  it('is out when par_min is missing and stock is zero', () => {
    expect(stockStatus(product({ current_stock: 0, par_min: null }))).toBe('out')
  })

  it('handles a par_min of zero', () => {
    expect(stockStatus(product({ current_stock: 0, par_min: 0 }))).toBe('out')
    expect(stockStatus(product({ current_stock: 0.5, par_min: 0 }))).toBe('in-stock')
  })

  it('handles fractional stock', () => {
    expect(stockStatus(product({ current_stock: 0.5, par_min: 2 }))).toBe('low')
    expect(stockStatus(product({ current_stock: 2.5, par_min: 2 }))).toBe('in-stock')
  })
})

describe('needsReorder', () => {
  it('triggers at exactly par_min', () => {
    expect(needsReorder(product({ current_stock: 4, par_min: 4 }))).toBe(true)
  })

  it('does not trigger just above par_min', () => {
    expect(needsReorder(product({ current_stock: 4.01, par_min: 4 }))).toBe(false)
  })

  it('does not trigger without a par_min', () => {
    expect(needsReorder(product({ current_stock: 0, par_min: null }))).toBe(false)
  })
})

describe('suggestedOrderQuantity', () => {
  it('orders up to par_max when at par_min', () => {
    // Exactly at the reorder point: due, and the shortfall is the full gap.
    expect(suggestedOrderQuantity(product({ current_stock: 4, par_min: 4, par_max: 12 }))).toBe(8)
  })

  it('orders up to par_max when below par_min', () => {
    expect(suggestedOrderQuantity(product({ current_stock: 1, par_min: 4, par_max: 12 }))).toBe(11)
  })

  it('orders the full par_max from zero stock', () => {
    expect(suggestedOrderQuantity(product({ current_stock: 0, par_min: 4, par_max: 12 }))).toBe(12)
  })

  it('orders nothing when above par_min', () => {
    expect(suggestedOrderQuantity(product({ current_stock: 5, par_min: 4, par_max: 12 }))).toBe(0)
  })

  it('orders nothing when above par_max', () => {
    // Overstocked. Not due, and certainly not something to add to.
    expect(suggestedOrderQuantity(product({ current_stock: 20, par_min: 4, par_max: 12 }))).toBe(0)
  })

  it('orders nothing when par values are missing', () => {
    expect(suggestedOrderQuantity(product({ current_stock: 0, par_min: null, par_max: 12 }))).toBe(
      0
    )
    expect(suggestedOrderQuantity(product({ current_stock: 0, par_min: 4, par_max: null }))).toBe(0)
    expect(
      suggestedOrderQuantity(product({ current_stock: 0, par_min: null, par_max: null }))
    ).toBe(0)
  })

  it('covers the shortfall when stock has gone negative', () => {
    // -2 on hand against a par_max of 12 needs 14 to get back to target.
    expect(suggestedOrderQuantity(product({ current_stock: -2, par_min: 4, par_max: 12 }))).toBe(14)
  })

  it('returns an exact fractional shortfall, unrounded', () => {
    // Suggest, do not automate: the honest answer is the true gap. The user
    // rounds to something orderable when placing.
    expect(suggestedOrderQuantity(product({ current_stock: 1.5, par_min: 4, par_max: 12 }))).toBe(
      10.5
    )
  })

  it('orders nothing when par_min equals par_max and stock is exactly there', () => {
    // Due (at par_min) but already at target, so the shortfall is zero.
    expect(suggestedOrderQuantity(product({ current_stock: 5, par_min: 5, par_max: 5 }))).toBe(0)
  })

  it('never returns a negative quantity', () => {
    // par_max >= par_min is a DB constraint, so this combination cannot be
    // stored. Clamped regardless — a negative suggestion would subtract stock.
    expect(suggestedOrderQuantity({ current_stock: 10, par_min: 20, par_max: 5 })).toBe(0)
  })

  it('agrees with needsReorder about what is due', () => {
    const cases: ProductStockFields[] = [
      { current_stock: 0, par_min: 4, par_max: 12 },
      { current_stock: 4, par_min: 4, par_max: 12 },
      { current_stock: 5, par_min: 4, par_max: 12 },
      { current_stock: 12, par_min: 4, par_max: 12 },
      { current_stock: 5, par_min: 5, par_max: 5 }
    ]
    for (const c of cases) {
      // Anything with a positive suggestion must be something needsReorder agrees on.
      if (suggestedOrderQuantity(c) > 0) expect(needsReorder(c)).toBe(true)
    }
  })
})
