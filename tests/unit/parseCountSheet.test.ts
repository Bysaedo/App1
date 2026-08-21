import { describe, it, expect } from 'vitest'
import {
  parseCountSheets,
  columnLetter,
  normaliseName,
  type SheetInput
} from '../../scripts/lib/parseCountSheet.ts'

/**
 * Reading a count out of the venue's working spreadsheet.
 *
 * Every test here is a way the file can lie to a naive reader. It is a document
 * someone types into weekly, not an export: the columns move between sections,
 * one column is computed, and most of the sheet is simply not filled in.
 */

const cell = (value: string | number | null, formula = false) => ({ value, formula })
const row = (...values: Array<string | number | null>) => values.map((v) => cell(v))

/** The Drinks layout: Current stock in F. */
const DRINKS_HEADER = row(
  'Liquor- Big bottles',
  'Prev. stock',
  'Used since last order',
  'To order',
  'Company',
  'Current stock'
)

/** The "Extras / Other" layout: Current stock in E, Company in F. */
const EXTRAS_HEADER = row(
  'Extras / Other',
  'Prev Stock',
  'Used since last order',
  'To order',
  'Current Stock',
  'Company'
)

function sheet(name: string, rows: Array<Array<{ value: string | number | null }>>): SheetInput {
  return { name, rows } as SheetInput
}

describe('finding the count column', () => {
  it('reads it from each section, not from a fixed letter', () => {
    // The trap this file sets. Five sections carry the count in F and one
    // carries it in E, with Company in F — so "column F" would take a value out
    // of the Company column and write it to the ledger as stock.
    const parsed = parseCountSheets([
      sheet('Drinks', [
        DRINKS_HEADER,
        row('Bacardi', 31, 7, null, null, 24),
        EXTRAS_HEADER,
        row("Rose's- Lime", 7, null, null, null, 7)
      ])
    ])

    expect(parsed.sections.map((s) => s.column)).toEqual(['F', 'E'])
    expect(parsed.candidates).toHaveLength(1)
    expect(parsed.candidates[0]).toMatchObject({ name: 'Bacardi', quantity: 24, column: 'F' })
    // The 7 sitting in F belongs to the Company column here and is never read.
    expect(parsed.skipped.find((s) => s.name === "Rose's- Lime")?.reason).toBe('blank')
  })

  it('skips a whole section that has no count column at all', () => {
    // The Food sheet: every section is headed In stock / Used / To order /
    // Company, and none of them has been counted.
    const parsed = parseCountSheets([
      sheet('Food', [
        row('Food', 'In stock', 'Used since last order', 'To order', 'Company'),
        row('Beef Stick- Spicy', 2, null, null, null)
      ])
    ])

    expect(parsed.sections[0]!.column).toBeNull()
    expect(parsed.candidates).toEqual([])
    expect(parsed.skipped[0]).toMatchObject({
      name: 'Beef Stick- Spicy',
      reason: 'no-count-column'
    })
  })

  it('needs two header labels before it will start a section', () => {
    // A product called "Company" must not be able to open a section and drag
    // the column mapping with it.
    const parsed = parseCountSheets([
      sheet('Drinks', [DRINKS_HEADER, row('Company', null, null, null, null, 5)])
    ])
    expect(parsed.sections).toHaveLength(1)
    expect(parsed.candidates[0]).toMatchObject({ name: 'Company', quantity: 5 })
  })
})

describe('never inventing a number', () => {
  const parse = (r: Array<{ value: string | number | null; formula?: boolean }>) =>
    parseCountSheets([sheet('Drinks', [DRINKS_HEADER, r])])

  it('treats a blank as not counted, never as zero', () => {
    // The whole point of the exercise. A blank means she has not got to that
    // shelf yet; writing zero would empty the product and order a full case.
    const parsed = parse(row('Baileys', 3, 3, null, null, null))
    expect(parsed.candidates).toEqual([])
    expect(parsed.skipped[0]!.reason).toBe('blank')
  })

  it('treats an empty string as blank too', () => {
    expect(parse(row('Baileys', 3, 3, null, null, '')).skipped[0]!.reason).toBe('blank')
  })

  it('keeps an explicit zero, which is a real observation', () => {
    // Counted, and there were none. Different from not having looked.
    const parsed = parse(row('Carbliss- Black Cherry', 0, 0, null, null, 0))
    expect(parsed.candidates[0]).toMatchObject({ quantity: 0 })
  })

  it('refuses a computed cell', () => {
    // Column C of this file is "=B-F". A derived number arriving as an
    // observation is the books agreeing with themselves.
    const parsed = parse([...row('Bacardi', 31, 7, null, null), cell(24, true)])
    expect(parsed.candidates).toEqual([])
    expect(parsed.skipped[0]).toMatchObject({ reason: 'derived' })
  })

  it('refuses text it cannot read rather than guessing at it', () => {
    const parsed = parse(row('Coffee- Regular', 'Full', null, null, null, '1/4 Tub'))
    expect(parsed.candidates).toEqual([])
    expect(parsed.skipped[0]).toMatchObject({ reason: 'unreadable' })
  })

  it('refuses a negative count', () => {
    // A ledger can go negative through an adjustment. A shelf cannot.
    const parsed = parse(row('Malibu', 4, null, null, null, -3))
    expect(parsed.candidates).toEqual([])
    expect(parsed.skipped[0]).toMatchObject({ reason: 'negative' })
  })

  it('never reads the previous-stock column', () => {
    // "Prev. stock" does not match the app and is not the count. If it leaked
    // in, this row would apply 31 instead of being skipped.
    const parsed = parse(row('Bacardi', 31, 7, null, null, null))
    expect(parsed.candidates).toEqual([])
  })
})

describe('repeated names', () => {
  it('reports a name listed twice even when neither row was counted', () => {
    // "Crown Royal- Apple" is listed twice with 11 and 6 — in the previous-stock
    // column. Both counts are blank, so nothing is applied either way, but the
    // repetition is worth showing.
    const parsed = parseCountSheets([
      sheet('Drinks', [
        DRINKS_HEADER,
        row('Crown Royal- Apple', 11, 11, null, null, null),
        row('Crown Royal- Apple', 6, 6, null, null, null)
      ])
    ])

    expect(parsed.candidates).toEqual([])
    expect(parsed.duplicates).toHaveLength(1)
    expect(parsed.duplicates[0]!.name).toBe('Crown Royal- Apple')
    expect(parsed.duplicates[0]!.occurrences.map((o) => o.quantity)).toEqual([null, null])
  })

  it('matches names case-insensitively and ignores stray spacing', () => {
    const parsed = parseCountSheets([
      sheet('Drinks', [
        DRINKS_HEADER,
        row('El Jimador', null, null, null, null, 36),
        row('el  jimador ', null, null, null, null, 90)
      ])
    ])
    expect(parsed.duplicates).toHaveLength(1)
  })
})

describe('helpers', () => {
  it('names columns the way the spreadsheet does', () => {
    expect([0, 4, 5, 25, 26].map(columnLetter)).toEqual(['A', 'E', 'F', 'Z', 'AA'])
  })

  it('normalises only for matching, not for display', () => {
    expect(normaliseName("  Rose's-   Lime ")).toBe("rose's- lime")
  })
})
