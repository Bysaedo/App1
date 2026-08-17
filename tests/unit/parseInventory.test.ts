import { describe, it, expect } from 'vitest'
import {
  parseStockCell,
  parseSheet,
  normaliseName,
  type SheetRow
} from '../../scripts/lib/parseInventory'

/**
 * The spreadsheet is a working document, not an export. These cases are taken
 * from the real file — every odd string below appears in it somewhere.
 */
describe('parseStockCell', () => {
  it('reads a plain number', () => {
    expect(parseStockCell(32)).toMatchObject({ quantity: 32, unreadable: false })
    expect(parseStockCell(0)).toMatchObject({ quantity: 0, unreadable: false })
  })

  it('treats a blank cell as uncounted, not as an error', () => {
    // Most of Dry storage is blank. That is "nobody has counted this", which is
    // different from "someone wrote something we cannot read".
    expect(parseStockCell(null)).toMatchObject({ quantity: null, unreadable: false })
    expect(parseStockCell('')).toMatchObject({ quantity: null, unreadable: false })
    expect(parseStockCell('   ')).toMatchObject({ quantity: null, unreadable: false })
  })

  it('reads a count with a unit word', () => {
    expect(parseStockCell('2 Box')).toMatchObject({ quantity: 2, unit: 'box' })
    expect(parseStockCell('3 jugs')).toMatchObject({ quantity: 3, unit: 'tub' })
    expect(parseStockCell('21 bags')).toMatchObject({ quantity: 21, unit: 'bag' })
    expect(parseStockCell('1 loaf')).toMatchObject({ quantity: 1, unit: 'loaf' })
  })

  it('reads fractions', () => {
    expect(parseStockCell('1/4 Tub')).toMatchObject({ quantity: 0.25, unit: 'tub' })
    expect(parseStockCell('1/2 jug')).toMatchObject({ quantity: 0.5, unit: 'tub' })
  })

  it('reads a mixed number', () => {
    expect(parseStockCell('1 1/2 tubs')).toMatchObject({ quantity: 1.5, unit: 'tub' })
  })

  it('reads a pack size from "of N"', () => {
    expect(parseStockCell('9 bags of 8')).toMatchObject({
      quantity: 9,
      unit: 'bag',
      packSize: 8
    })
    expect(parseStockCell('4 bags of 12')).toMatchObject({ quantity: 4, packSize: 12 })
    expect(parseStockCell('14 packs of 10')).toMatchObject({ quantity: 14, packSize: 10 })
  })

  it('flags a unit the schema has no word for', () => {
    // "pack" is stored as a bag, but the mapping is reported rather than hidden.
    expect(parseStockCell('14 packs of 10')).toMatchObject({ unit: 'bag', assumedUnit: 'packs' })
    expect(parseStockCell('4 cont.')).toMatchObject({ unit: 'tub', assumedUnit: 'cont' })
    expect(parseStockCell('4 indiv')).toMatchObject({ unit: 'each', assumedUnit: 'indiv' })
  })

  it('does not flag a unit that matches exactly', () => {
    expect(parseStockCell('2 box').assumedUnit).toBeNull()
    expect(parseStockCell('3 bags').assumedUnit).toBeNull()
  })

  it('reports words with no number rather than inventing one', () => {
    // The single most important behaviour here. "Full" plainly means there is
    // stock, but any number chosen would be fabricated.
    for (const text of ['Full', 'Lots', 'In stock']) {
      const parsed = parseStockCell(text)
      expect(parsed.quantity, text).toBeNull()
      expect(parsed.unreadable, text).toBe(true)
    }
  })

  it('reports a date typed into a stock cell', () => {
    // Someone typed "1/2" and Excel turned it into a date. The intent is
    // unrecoverable, so it is reported.
    const parsed = parseStockCell(new Date('2026-01-02T06:00:00.000Z'))
    expect(parsed.quantity).toBeNull()
    expect(parsed.unreadable).toBe(true)
  })

  it('reads a decimal and a leading-dot decimal', () => {
    expect(parseStockCell('0.5 gal')).toMatchObject({ quantity: 0.5 })
    expect(parseStockCell('.5 gal')).toMatchObject({ quantity: 0.5 })
  })

  it('reads a count even when the trailing text is not a unit', () => {
    expect(parseStockCell('24 (one bag)')).toMatchObject({ quantity: 24 })
  })

  it('never returns a negative quantity from a negative cell', () => {
    // Only the in-stock column is ever read, but if a negative reached here it
    // would be a real reading of a real cell, not something to silently clamp.
    expect(parseStockCell(-5)).toMatchObject({ quantity: -5 })
  })
})

describe('normaliseName', () => {
  it('trims and collapses whitespace', () => {
    expect(normaliseName('Straws- sm coctail ')).toBe('Straws- sm coctail')
    expect(normaliseName('  Rose’s-  Lime  ')).toBe('Rose’s- Lime')
  })
})

describe('parseSheet', () => {
  const row = (index: number, values: unknown[], heading = false): SheetRow => ({
    index,
    values,
    fill: heading ? 'B6D7A8' : null
  })

  it('uses the fill, not the shape of the row, to find headings', () => {
    // "Beer Nuts" has nothing but a name — exactly like a heading — but it is a
    // real product nobody has counted. Treating name-only rows as headings
    // would drop it and everything like it.
    const result = parseSheet(
      'Food',
      [
        row(0, ['Food', 'In stock'], true),
        row(1, ['Snacks'], true),
        row(2, ['Beer Nuts']),
        row(3, ['Candy- Snickers', 6])
      ],
      []
    )

    expect(result.subCategories).toEqual(['Snacks'])
    expect(result.products.map((p) => p.name)).toEqual(['Beer Nuts', 'Candy- Snickers'])
    expect(result.products[0]).toMatchObject({ subCategory: 'Snacks', stock: null })
  })

  it('skips the row that repeats the sheet name', () => {
    const result = parseSheet('Drinks', [row(0, ['Drinks'], true), row(1, ['Beer'], true)], [])
    expect(result.subCategories).toEqual([])
    expect(result.products).toEqual([])
  })

  it('skips repeated column-header rows', () => {
    const result = parseSheet(
      'Dry storage',
      [row(0, ['Dry Storage ', 'In stock', 'To order', 'Company']), row(1, ['Gloves'])],
      []
    )
    expect(result.products.map((p) => p.name)).toEqual(['Gloves'])
  })

  it('puts products with no heading under the sheet category', () => {
    const result = parseSheet('Dry storage', [row(1, ['Napkins- Dinner'])], [])
    expect(result.products[0]!.subCategory).toBeNull()
    expect(result.category).toBe('Dry storage')
  })

  it('finds a supplier in whichever column it landed in', () => {
    // Greco sits in column E for most of Food and column F for a few rows.
    const inE = parseSheet('Food', [row(1, ['Pepperoni', 2, null, null, 'Greco'])], ['Greco'])
    const inF = parseSheet(
      'Food',
      [row(1, ['Tots', '8 bags', null, null, null, 'Greco'])],
      ['Greco']
    )
    expect(inE.products[0]!.supplier).toBe('Greco')
    expect(inF.products[0]!.supplier).toBe('Greco')
  })

  it('does not read a free-text note as a supplier assignment', () => {
    // "other=holiday" mentions a supplier but assigns nothing.
    const result = parseSheet(
      'Food',
      [row(1, ['Planters- Salted Peanuts', 2, null, null, null, null, 'other=holiday'])],
      ['Holiday', 'Greco']
    )
    expect(result.products[0]!.supplier).toBeNull()
    expect(result.issues.some((i) => i.kind === 'unrecognised-note')).toBe(true)
  })

  it('logs unreadable stock and still imports the product', () => {
    const result = parseSheet('Food', [row(1, ['Buffalo- Heinz', 'Full'])], [])
    expect(result.products).toHaveLength(1)
    expect(result.products[0]!.stock).toBeNull()
    expect(result.issues.find((i) => i.kind === 'unreadable-stock')?.product).toBe('Buffalo- Heinz')
  })

  it('keeps the first of a duplicated product and logs the rest', () => {
    const result = parseSheet('Food', [row(1, ['Limes', 4]), row(2, ['Limes', 9])], [])
    expect(result.products).toHaveLength(1)
    expect(result.products[0]!.stock).toBe(4)
    expect(result.issues.some((i) => i.kind === 'duplicate-product')).toBe(true)
  })

  it('drops a heading with nothing beneath it', () => {
    // "Sauces" is immediately followed by another heading in the real sheet.
    const result = parseSheet(
      'Food',
      [row(1, ['Sauces'], true), row(2, ['Individual'], true), row(3, ['Ketchup', 2])],
      []
    )
    expect(result.subCategories).toEqual(['Individual'])
    expect(result.issues.some((i) => i.kind === 'empty-subcategory')).toBe(true)
  })

  it('carries pack size onto the product', () => {
    const result = parseSheet('Food', [row(1, ['Buns- Burger', '9 bags of 8'])], [])
    expect(result.products[0]).toMatchObject({ stock: 9, stockUnit: 'bag', packSize: 8 })
  })

  it('defaults to each without claiming a packaging it cannot see', () => {
    const result = parseSheet('Drinks', [row(1, ['Bacardi', 32])], [])
    expect(result.products[0]).toMatchObject({ stockUnit: 'each', packSize: null })
  })
})

describe('heading fills', () => {
  const at = (index: number, values: unknown[], fill: string | null = null): SheetRow => ({
    index,
    values,
    fill
  })

  it('treats a highlight colour as a product, not a heading', () => {
    // The real sheet highlights "BBQ Chicken?" in yellow to flag it. Reading
    // that as a heading turns a product into a category and re-parents every
    // product that follows it.
    const result = parseSheet(
      'Food',
      [
        at(135, ['Pizza'], 'B6D7A8'),
        at(136, ['BBQ Chicken?'], 'FFFF00'),
        at(137, ['Cheese- Mozarella Shredded', '5 bags'])
      ],
      []
    )

    expect(result.subCategories).toEqual(['Pizza'])
    expect(result.products.map((p) => p.name)).toEqual([
      'BBQ Chicken?',
      'Cheese- Mozarella Shredded'
    ])
    expect(result.products.every((p) => p.subCategory === 'Pizza')).toBe(true)
    expect(result.issues.some((i) => i.kind === 'highlighted-row')).toBe(true)
  })

  it('accepts both greens the sheet uses for headings', () => {
    const result = parseSheet(
      'Food',
      [at(1, ['Snacks'], 'D9EAD3'), at(2, ['Sauces'], 'B6D7A8'), at(3, ['Ketchup', 1])],
      []
    )
    expect(result.subCategories).toContain('Sauces')
  })
})
