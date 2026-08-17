import { describe, it, expect } from 'vitest'
import {
  ML_PER_US_FLUID_OUNCE,
  itemsPerStockUnit,
  isPourable,
  poursPerBottle,
  stockToItems,
  itemsToStock,
  stockToPours,
  poursToStock,
  describeUnit,
  isLiquorCategoryName,
  type ProductUnitFields
} from '../../app/utils/units'

/** Builds a product with only the unit fields set; everything defaults to "not liquor, no pack". */
function product(overrides: Partial<ProductUnitFields> = {}): ProductUnitFields {
  return {
    stock_unit: 'each',
    pack_size: null,
    bottle_size_ml: null,
    pour_size_oz: null,
    ...overrides
  }
}

describe('itemsPerStockUnit', () => {
  it('is 1:1 for packaged goods with no pack size', () => {
    for (const unit of ['each', 'bottle', 'can', 'tub', 'loaf']) {
      expect(itemsPerStockUnit(product({ stock_unit: unit }))).toBe(1)
    }
  })

  it('uses pack_size when present', () => {
    expect(itemsPerStockUnit(product({ stock_unit: 'bag', pack_size: 8 }))).toBe(8)
    expect(itemsPerStockUnit(product({ stock_unit: 'case', pack_size: 24 }))).toBe(24)
  })

  it('supports a fractional pack size', () => {
    expect(itemsPerStockUnit(product({ pack_size: 2.5 }))).toBe(2.5)
  })

  it('falls back to 1 for values the database should never allow', () => {
    // pack_size > 0 is a CHECK constraint, so these are unreachable through the
    // app. Guarded so bad data cannot multiply a venue's stock by zero.
    expect(itemsPerStockUnit(product({ pack_size: 0 }))).toBe(1)
    expect(itemsPerStockUnit(product({ pack_size: -5 }))).toBe(1)
    expect(itemsPerStockUnit(product({ pack_size: Number.NaN }))).toBe(1)
  })
})

describe('stockToItems / itemsToStock', () => {
  it('converts through the pack size', () => {
    const bagOfEight = product({ stock_unit: 'bag', pack_size: 8 })
    expect(stockToItems(bagOfEight, 3)).toBe(24)
    expect(itemsToStock(bagOfEight, 24)).toBe(3)
  })

  it('is 1:1 without a pack size', () => {
    const cans = product({ stock_unit: 'can' })
    expect(stockToItems(cans, 7)).toBe(7)
    expect(itemsToStock(cans, 7)).toBe(7)
  })

  it('keeps fractional stock — half a case is a real quantity', () => {
    const caseOf12 = product({ stock_unit: 'case', pack_size: 12 })
    expect(stockToItems(caseOf12, 0.5)).toBe(6)
    expect(itemsToStock(caseOf12, 6)).toBe(0.5)
    expect(itemsToStock(caseOf12, 18)).toBe(1.5)
  })

  it('round-trips', () => {
    const p = product({ pack_size: 6 })
    for (const qty of [0, 1, 2.5, 13.75]) {
      expect(itemsToStock(p, stockToItems(p, qty))).toBeCloseTo(qty, 10)
    }
  })

  it('handles zero', () => {
    expect(stockToItems(product({ pack_size: 8 }), 0)).toBe(0)
  })
})

describe('poursPerBottle', () => {
  it('is null when the product is not liquor', () => {
    expect(poursPerBottle(product())).toBeNull()
    expect(isPourable(product())).toBe(false)
  })

  it('is null when only one of the two fields is set', () => {
    expect(poursPerBottle(product({ bottle_size_ml: 750 }))).toBeNull()
    expect(poursPerBottle(product({ pour_size_oz: 1.5 }))).toBeNull()
  })

  it('derives from the bottle, never a hardcoded shot count', () => {
    // 750ml at 1.5oz -> 750 / (1.5 * 29.5735...) = 16.907...
    const gin = product({ stock_unit: 'bottle', bottle_size_ml: 750, pour_size_oz: 1.5 })
    expect(poursPerBottle(gin)).toBeCloseTo(16.907, 3)
  })

  it('gives a different answer for a different bottle size', () => {
    const litre = product({ bottle_size_ml: 1000, pour_size_oz: 1.5 })
    const handle = product({ bottle_size_ml: 1750, pour_size_oz: 1.5 })
    expect(poursPerBottle(litre)).toBeCloseTo(22.543, 3)
    expect(poursPerBottle(handle)).toBeCloseTo(39.45, 2)
    // The whole point of deriving: these must not be equal.
    expect(poursPerBottle(litre)).not.toBeCloseTo(poursPerBottle(handle)!, 1)
  })

  it('gives a different answer for a different pour size', () => {
    const shot = product({ bottle_size_ml: 750, pour_size_oz: 1 })
    const double = product({ bottle_size_ml: 750, pour_size_oz: 2 })
    expect(poursPerBottle(shot)).toBeCloseTo(25.36, 2)
    expect(poursPerBottle(double)).toBeCloseTo(12.68, 2)
    // Twice the pour, half the servings.
    expect(poursPerBottle(shot)! / poursPerBottle(double)!).toBeCloseTo(2, 10)
  })

  it('is returned unrounded', () => {
    const gin = product({ bottle_size_ml: 750, pour_size_oz: 1.5 })
    expect(Number.isInteger(poursPerBottle(gin))).toBe(false)
  })

  it('uses the US fluid ounce', () => {
    // One bottle sized exactly one ounce yields exactly one 1oz pour.
    const oneOunce = product({ bottle_size_ml: ML_PER_US_FLUID_OUNCE, pour_size_oz: 1 })
    expect(poursPerBottle(oneOunce)).toBeCloseTo(1, 10)
  })
})

describe('stockToPours', () => {
  it('is null for non-liquor', () => {
    expect(stockToPours(product({ stock_unit: 'loaf' }), 5)).toBeNull()
  })

  it('scales with stock', () => {
    const gin = product({ stock_unit: 'bottle', bottle_size_ml: 750, pour_size_oz: 1.5 })
    expect(stockToPours(gin, 1)).toBeCloseTo(16.907, 3)
    // 2 x 16.90701..., not 2 x the rounded 16.907.
    expect(stockToPours(gin, 2)).toBeCloseTo(33.814, 3)
  })

  it('handles a fractional bottle', () => {
    const gin = product({ bottle_size_ml: 750, pour_size_oz: 1.5 })
    expect(stockToPours(gin, 0.5)).toBeCloseTo(8.454, 3)
  })

  it('composes through pack size for a case of bottles', () => {
    // A case of 12 x 750ml, poured at 1.5oz: 12 bottles' worth per case.
    const caseOfGin = product({
      stock_unit: 'case',
      pack_size: 12,
      bottle_size_ml: 750,
      pour_size_oz: 1.5
    })
    const singleBottle = product({ stock_unit: 'bottle', bottle_size_ml: 750, pour_size_oz: 1.5 })
    expect(stockToPours(caseOfGin, 1)).toBeCloseTo(stockToPours(singleBottle, 12)!, 10)
  })

  it('round-trips through poursToStock', () => {
    const gin = product({ stock_unit: 'bottle', bottle_size_ml: 750, pour_size_oz: 1.5 })
    for (const qty of [0.25, 1, 3.5]) {
      expect(poursToStock(gin, stockToPours(gin, qty)!)).toBeCloseTo(qty, 10)
    }
  })

  it('returns zero pours for zero stock', () => {
    const gin = product({ bottle_size_ml: 750, pour_size_oz: 1.5 })
    expect(stockToPours(gin, 0)).toBe(0)
  })
})

describe('describeUnit', () => {
  it('reads the bare unit when there is nothing else', () => {
    expect(describeUnit(product({ stock_unit: 'can' }))).toBe('can')
  })

  it('includes the pack size', () => {
    expect(describeUnit(product({ stock_unit: 'bag', pack_size: 8 }))).toBe('bag of 8')
  })

  it('includes bottle and pour sizes for liquor', () => {
    expect(
      describeUnit(product({ stock_unit: 'bottle', bottle_size_ml: 750, pour_size_oz: 1.5 }))
    ).toBe('bottle · 750ml · 1.5oz pour')
  })
})

describe('isLiquorCategoryName', () => {
  it('matches the categories the pilot sheet actually uses', () => {
    expect(isLiquorCategoryName('Liquor- Big bottles')).toBe(true)
    expect(isLiquorCategoryName('Liquor- Shooters')).toBe(true)
  })

  it('does not match the rest', () => {
    for (const name of ['Beer', 'Snacks', 'Soda- Indiv.', 'Dry storage', null, undefined]) {
      expect(isLiquorCategoryName(name), String(name)).toBe(false)
    }
  })
})
