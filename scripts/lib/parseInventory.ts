/**
 * Parsing for the pilot venue's inventory spreadsheet.
 *
 * Kept pure — no file or database access — because this is where the real risk
 * lives. The sheet is a working document rather than an export: columns drift
 * between sections, stock cells hold things like "1/4 Tub", "Full" and, in a
 * few places, a date. Getting this wrong silently imports wrong stock levels,
 * which is precisely the corruption the app exists to prevent, so it is
 * separated out and tested directly.
 *
 * The guiding rule throughout: NEVER INVENT A NUMBER. A cell that cannot be
 * read becomes a product with no stock and an entry in the issue log. It is
 * better to show the manager an empty figure she can correct than a confident
 * one she cannot tell is wrong.
 */

/** The stock_unit values the database accepts. */
export const STOCK_UNITS = ['each', 'bottle', 'can', 'bag', 'box', 'case', 'tub', 'loaf'] as const
export type StockUnit = (typeof STOCK_UNITS)[number]

/**
 * Words the sheet uses, mapped to the units the schema has.
 *
 * `exact` entries are the unit itself (or a plural). `assumed` entries are a
 * judgement call — the schema has no "pack", "jug" or "container", so those are
 * mapped to the nearest physical equivalent and flagged in the issue log, so
 * the mapping is visible rather than buried.
 */
const UNIT_ALIASES: Array<{ unit: StockUnit; words: string[]; exact: boolean }> = [
  { unit: 'each', words: ['each', 'ea'], exact: true },
  { unit: 'each', words: ['indiv', 'individual', 'indivs', 'piece', 'pieces', 'pc'], exact: false },
  { unit: 'bottle', words: ['bottle', 'bottles', 'btl'], exact: true },
  { unit: 'can', words: ['can', 'cans'], exact: true },
  { unit: 'bag', words: ['bag', 'bags'], exact: true },
  { unit: 'bag', words: ['pack', 'packs', 'packet', 'packets'], exact: false },
  { unit: 'box', words: ['box', 'boxes'], exact: true },
  { unit: 'case', words: ['case', 'cases'], exact: true },
  { unit: 'tub', words: ['tub', 'tubs'], exact: true },
  {
    unit: 'tub',
    words: ['jug', 'jugs', 'container', 'containers', 'cont', 'jar', 'jars'],
    exact: false
  },
  { unit: 'loaf', words: ['loaf', 'loafs', 'loaves'], exact: true }
]

export type IssueKind =
  | 'unreadable-stock'
  | 'assumed-unit'
  | 'duplicate-product'
  | 'unrecognised-note'
  | 'empty-subcategory'
  | 'highlighted-row'

export interface Issue {
  kind: IssueKind
  sheet: string
  row: number
  product: string | null
  detail: string
}

export interface ParsedQuantity {
  /** null when the cell was blank or could not be read. */
  quantity: number | null
  unit: StockUnit | null
  packSize: number | null
  /** True when the cell held something, but nothing readable as a number. */
  unreadable: boolean
  /** Set when a unit word was mapped to a near-equivalent rather than matched exactly. */
  assumedUnit: string | null
}

const BLANK: ParsedQuantity = {
  quantity: null,
  unit: null,
  packSize: null,
  unreadable: false,
  assumedUnit: null
}

/** Collapses whitespace and trims. Several names in the sheet have trailing spaces. */
export function normaliseName(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Reads a leading count, which may be a decimal, a fraction, or a mixed number. */
function readLeadingNumber(text: string): { value: number; rest: string } | null {
  // "1 1/2 tubs" — whole number followed by a fraction.
  const mixed = text.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)\b(.*)$/)
  if (mixed) {
    const [, whole, numerator, denominator, rest] = mixed
    const d = Number(denominator)
    if (d !== 0) return { value: Number(whole) + Number(numerator) / d, rest: rest ?? '' }
  }

  // "1/4 Tub"
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)\b(.*)$/)
  if (fraction) {
    const [, numerator, denominator, rest] = fraction
    const d = Number(denominator)
    if (d !== 0) return { value: Number(numerator) / d, rest: rest ?? '' }
  }

  // "2 Box", "0.5 gal", ".5 gal"
  const plain = text.match(/^(\d*\.?\d+)\b(.*)$/)
  if (plain) {
    const value = Number(plain[1])
    if (Number.isFinite(value)) return { value, rest: plain[2] ?? '' }
  }

  return null
}

function matchUnit(text: string): { unit: StockUnit; exact: boolean; word: string } | null {
  const words = text.toLowerCase().match(/[a-z.]+/g) ?? []
  for (const word of words) {
    const cleaned = word.replace(/\.$/, '')
    for (const alias of UNIT_ALIASES) {
      if (alias.words.includes(cleaned))
        return { unit: alias.unit, exact: alias.exact, word: cleaned }
    }
  }
  return null
}

/**
 * Reads one "in stock" cell.
 *
 * Only ever reads the in-stock column. The sheet's "used since last order"
 * column carries broken formulas — it contains negative usage in a dozen rows,
 * which would mean stock appearing from nowhere — so stock is never derived
 * from it.
 */
export function parseStockCell(value: unknown): ParsedQuantity {
  if (value === null || value === undefined) return BLANK

  // A date in a stock cell is someone typing "1/2" and Excel helpfully
  // reinterpreting it. The original intent is unrecoverable, so it is reported
  // rather than guessed at.
  if (value instanceof Date) {
    return { ...BLANK, unreadable: true }
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? { ...BLANK, quantity: value } : { ...BLANK, unreadable: true }
  }

  const text = normaliseName(value)
  if (!text) return BLANK

  const leading = readLeadingNumber(text)
  if (!leading) {
    // "Full", "Lots" — a real answer from a human, but not a number.
    return { ...BLANK, unreadable: true }
  }

  // "9 bags of 8", "14 packs of 10" — the trailing count is the pack size.
  const packMatch = leading.rest.match(/\bof\s+(\d*\.?\d+)/i)
  const packSize = packMatch ? Number(packMatch[1]) : null

  const unitMatch = matchUnit(leading.rest)

  return {
    quantity: leading.value,
    unit: unitMatch?.unit ?? null,
    packSize: packSize && Number.isFinite(packSize) && packSize > 0 ? packSize : null,
    unreadable: false,
    assumedUnit: unitMatch && !unitMatch.exact ? unitMatch.word : null
  }
}

// ---------------------------------------------------------------------------

/**
 * The two greens this spreadsheet uses for section headings — the darker one for
 * most headings, the lighter for "Snacks".
 *
 * Matching on the specific colours rather than "has any fill" is deliberate. The
 * sheet also uses a yellow highlight to flag a row for attention ("BBQ
 * Chicken?"), and treating that as a heading turns a product into a category and
 * silently re-parents the six products that follow it. Hardcoding is acceptable
 * here because this reads one known spreadsheet, not arbitrary uploads.
 */
export const HEADING_FILLS = ['B6D7A8', 'D9EAD3']

export interface SheetRow {
  index: number
  values: unknown[]
  /** Background fill of column A as an RGB hex string, or null when unfilled. */
  fill: string | null
}

function isHeadingFill(fill: string | null): boolean {
  return fill !== null && HEADING_FILLS.includes(fill.toUpperCase().slice(-6))
}

export interface ParsedProduct {
  name: string
  /** Sub-group name, or null when the product sits directly under the sheet's category. */
  subCategory: string | null
  supplier: string | null
  stockUnit: StockUnit
  packSize: number | null
  /** null when blank or unreadable — the product is created with no stock. */
  stock: number | null
  sheet: string
  row: number
}

export interface ParsedSheet {
  category: string
  subCategories: string[]
  products: ParsedProduct[]
  issues: Issue[]
}

/** A heading row repeats the column titles; "In stock" in column B is the tell. */
function isColumnHeaderRow(values: unknown[]): boolean {
  return normaliseName(values[1]).toLowerCase().startsWith('in stock')
}

/**
 * Finds a supplier for a row.
 *
 * Scans every column rather than a fixed one, because the sheet's columns drift:
 * "Greco" appears in column E for most of Food but column F for three rows in
 * Made Food. Only an EXACT name match counts, so free-text notes such as
 * "other=holiday" are reported instead of being read as an assignment.
 */
function findSupplier(
  values: unknown[],
  knownSuppliers: string[]
): { supplier: string | null; notes: string[] } {
  const lookup = new Map(knownSuppliers.map((s) => [s.toLowerCase(), s]))
  const notes: string[] = []
  let supplier: string | null = null

  for (let column = 2; column < values.length; column++) {
    const cell = values[column]
    if (typeof cell !== 'string') continue
    const text = normaliseName(cell)
    if (!text) continue

    const exact = lookup.get(text.toLowerCase())
    if (exact) {
      supplier ??= exact
      continue
    }

    // Mentions a supplier but isn't a clean assignment — worth a human's eye.
    if ([...lookup.keys()].some((name) => text.toLowerCase().includes(name))) {
      notes.push(text)
    }
  }

  return { supplier, notes }
}

/**
 * Turns one worksheet into categories and products.
 *
 * Headings are identified by their background fill, which is the only reliable
 * signal in this sheet: a row with just a name in column A is far more often a
 * product nobody has counted ("Beer Nuts", "Fritos") than a heading, so
 * treating text-alone as a heading would silently drop real stock items.
 */
export function parseSheet(
  sheetName: string,
  rows: SheetRow[],
  knownSuppliers: string[]
): ParsedSheet {
  const category = normaliseName(sheetName)
  const subCategories: string[] = []
  const products: ParsedProduct[] = []
  const issues: Issue[] = []
  const seen = new Map<string, ParsedProduct>()

  let currentSub: string | null = null

  for (const row of rows) {
    const name = normaliseName(row.values[0])
    if (!name) continue

    if (isHeadingFill(row.fill)) {
      // The first filled row repeats the sheet's own name; it titles the sheet
      // rather than opening a sub-group.
      if (name.toLowerCase() === category.toLowerCase()) continue
      currentSub = name
      if (!subCategories.includes(name)) subCategories.push(name)
      continue
    }

    if (isColumnHeaderRow(row.values)) continue

    // Filled, but not in a heading colour: the sheet's highlighter, flagging a
    // row for someone's attention. It stays a product, and gets surfaced.
    if (row.fill) {
      issues.push({
        kind: 'highlighted-row',
        sheet: sheetName,
        row: row.index + 1,
        product: name,
        detail: `Highlighted in the spreadsheet (fill ${row.fill}) — imported as a normal product.`
      })
    }

    const parsed = parseStockCell(row.values[1])
    const { supplier, notes } = findSupplier(row.values, knownSuppliers)

    for (const note of notes) {
      issues.push({
        kind: 'unrecognised-note',
        sheet: sheetName,
        row: row.index + 1,
        product: name,
        detail: `Mentions a supplier but is not a clean assignment: "${note}"`
      })
    }

    if (parsed.unreadable) {
      issues.push({
        kind: 'unreadable-stock',
        sheet: sheetName,
        row: row.index + 1,
        product: name,
        detail: `Could not read a quantity from ${JSON.stringify(
          row.values[1] instanceof Date
            ? (row.values[1] as Date).toISOString().slice(0, 10)
            : row.values[1]
        )} — imported with no stock.`
      })
    }

    if (parsed.assumedUnit) {
      issues.push({
        kind: 'assumed-unit',
        sheet: sheetName,
        row: row.index + 1,
        product: name,
        detail: `The sheet says "${parsed.assumedUnit}", which the schema has no unit for; stored as "${parsed.unit}".`
      })
    }

    const product: ParsedProduct = {
      name,
      subCategory: currentSub,
      supplier,
      // Nothing readable means nothing assumed. "each" is the neutral default,
      // not a claim about how the item is packaged.
      stockUnit: parsed.unit ?? 'each',
      packSize: parsed.packSize,
      stock: parsed.quantity,
      sheet: sheetName,
      row: row.index + 1
    }

    // Product names are the natural key for re-running, so a repeat would make
    // the import non-deterministic. Keep the first and report the rest.
    const key = name.toLowerCase()
    const existing = seen.get(key)
    if (existing) {
      issues.push({
        kind: 'duplicate-product',
        sheet: sheetName,
        row: row.index + 1,
        product: name,
        detail: `Already imported from ${existing.sheet} row ${existing.row}; this row was skipped.`
      })
      continue
    }

    seen.set(key, product)
    products.push(product)
  }

  // A heading with nothing under it would become an empty category.
  for (const sub of [...subCategories]) {
    if (!products.some((p) => p.subCategory === sub)) {
      subCategories.splice(subCategories.indexOf(sub), 1)
      issues.push({
        kind: 'empty-subcategory',
        sheet: sheetName,
        row: 0,
        product: null,
        detail: `Heading "${sub}" has no products beneath it; no category was created.`
      })
    }
  }

  return { category, subCategories, products, issues }
}
