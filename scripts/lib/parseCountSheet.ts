/**
 * Reads a weekly count out of the pilot venue's working spreadsheet.
 *
 * Separate from parseInventory.ts on purpose. That one imports structure —
 * products, categories, units, suppliers — from the original layout. This one
 * reads exactly one thing, the counted quantity, out of a file whose columns do
 * not match that layout and do not even match each other.
 *
 * THE COLUMN IS RESOLVED PER SECTION, FROM THAT SECTION'S OWN HEADER ROW.
 *
 * This is not defensive tidiness, it is the whole reason the file is dangerous.
 * On the Drinks sheet five sections carry "Current stock" in column F, and the
 * sixth — "Extras / Other" — carries it in E, with "Company" in F. A row in
 * that section has a stray 7 sitting in F. Reading "column F" as the count, as
 * the layout notes describe it, would take a value out of the Company column
 * and write it to the ledger as a stock correction. Resolving by header name
 * per section reads that section's count column, finds it empty, and applies
 * nothing.
 *
 * The Food sheet has no "Current stock" column at all, and Dry storage has one
 * in column D. Both fall out of the same rule rather than needing a special
 * case.
 *
 * The guiding rule, inherited from the original parser: NEVER INVENT A NUMBER.
 * A blank is not a zero. A cell that cannot be read is reported, not guessed.
 *
 * Kept pure — no file or database access — so it can be tested directly.
 */

/** One spreadsheet cell, reduced to what matters here. */
export interface SheetCell {
  value: string | number | null
  /** True when the cell is computed. A count must be typed, never derived. */
  formula?: boolean
}

export interface SheetInput {
  name: string
  /** Row-major, 0-based. Ragged rows are fine. */
  rows: SheetCell[][]
}

export interface CountCandidate {
  sheet: string
  /** 1-based, to match what the spreadsheet shows. */
  row: number
  name: string
  section: string
  /** Spreadsheet letter the count was read from, for the report. */
  column: string
  quantity: number
}

export type SkipReason =
  'blank' | 'no-count-column' | 'unreadable' | 'negative' | 'derived' | 'before-any-section'

export interface SkippedRow {
  sheet: string
  row: number
  name: string
  section: string
  reason: SkipReason
  detail?: string
}

export interface DuplicateName {
  name: string
  occurrences: Array<{ sheet: string; row: number; section: string; quantity: number | null }>
}

export interface SectionInfo {
  sheet: string
  row: number
  name: string
  /** Null when the section has no counted column at all. */
  column: string | null
}

export interface ParsedCountSheet {
  candidates: CountCandidate[]
  skipped: SkippedRow[]
  duplicates: DuplicateName[]
  sections: SectionInfo[]
}

/** Labels the venue uses in its header rows, in the spellings the file contains. */
const HEADER_LABEL =
  /^(prev\.? ?stock|used since last order|to order|company|current stock|in stock( \(indiv\)| \(boxes\))?|unit|count in box)$/i

const COUNT_LABEL = /^current stock$/i

/** Two labels, so a product that happens to be called "Company" cannot start a section. */
const MIN_HEADER_LABELS = 2

export function columnLetter(index: number): string {
  let letter = ''
  let n = index
  do {
    letter = String.fromCharCode(65 + (n % 26)) + letter
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return letter
}

function text(cell: SheetCell | undefined): string {
  if (!cell || cell.value === null || cell.value === undefined) return ''
  return String(cell.value).trim()
}

function isHeaderRow(row: SheetCell[]): boolean {
  let labels = 0
  for (const cell of row) if (HEADER_LABEL.test(text(cell))) labels++
  return labels >= MIN_HEADER_LABELS
}

function findCountColumn(row: SheetCell[]): number | null {
  for (let index = 0; index < row.length; index++) {
    if (COUNT_LABEL.test(text(row[index]))) return index
  }
  return null
}

/** Trimmed, inner whitespace collapsed, case folded. Used for matching only. */
export function normaliseName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function parseCountSheets(sheets: readonly SheetInput[]): ParsedCountSheet {
  const candidates: CountCandidate[] = []
  const skipped: SkippedRow[] = []
  const sections: SectionInfo[] = []
  const byName = new Map<string, NameGroup>()

  for (const sheet of sheets) {
    let section = ''
    /** Null before the first header, and for a section with no counted column. */
    let countIndex: number | null = null
    let inSection = false

    for (let r = 0; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] ?? []
      const rowNumber = r + 1
      const name = text(row[0])

      if (isHeaderRow(row)) {
        section = name
        countIndex = findCountColumn(row)
        inSection = true
        sections.push({
          sheet: sheet.name,
          row: rowNumber,
          name: section,
          column: countIndex === null ? null : columnLetter(countIndex)
        })
        continue
      }

      // A row with nothing in the product column is spacing, not a product.
      if (!name) continue

      const record = (reason: SkipReason, detail?: string) =>
        skipped.push({ sheet: sheet.name, row: rowNumber, name, section, reason, detail })

      if (!inSection) {
        // The sheet's own title line, above the first header.
        record('before-any-section')
        continue
      }

      if (countIndex === null) {
        record('no-count-column', `"${section}" has no Current stock column`)
        continue
      }

      const cell = row[countIndex]
      const raw = cell?.value ?? null
      const seenAt = { sheet: sheet.name, row: rowNumber, section, quantity: null as number | null }

      if (raw === null || raw === undefined || String(raw).trim() === '') {
        record('blank')
        remember(byName, name, seenAt)
        continue
      }

      // A count is something she wrote down after looking at a shelf. Column C
      // of this file is "=B-F", and a derived number reaching the ledger as an
      // observation would be the books agreeing with themselves.
      if (cell?.formula) {
        record('derived', `${columnLetter(countIndex)}${rowNumber} is a formula`)
        remember(byName, name, seenAt)
        continue
      }

      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        record('unreadable', `${columnLetter(countIndex)}${rowNumber} holds "${String(raw)}"`)
        remember(byName, name, seenAt)
        continue
      }

      if (raw < 0) {
        // Stock on a shelf cannot be negative. The ledger can go negative
        // through an adjustment, but a physical count cannot observe it.
        record('negative', `${columnLetter(countIndex)}${rowNumber} is ${raw}`)
        remember(byName, name, seenAt)
        continue
      }

      seenAt.quantity = raw
      remember(byName, name, seenAt)
      candidates.push({
        sheet: sheet.name,
        row: rowNumber,
        name,
        section,
        column: columnLetter(countIndex),
        quantity: raw
      })
    }
  }

  // Reported for every repeated name, counted or not. A name appearing twice is
  // worth seeing even when both rows are blank — that is the shape of the
  // "Crown Royal- Apple" problem, where the two values sit in a column this
  // parser deliberately never reads.
  const duplicates: DuplicateName[] = []
  for (const entry of byName.values()) {
    if (entry.occurrences.length > 1) {
      duplicates.push({ name: entry.name, occurrences: entry.occurrences })
    }
  }

  return { candidates, skipped, duplicates, sections }
}

interface NameGroup {
  /** As written in the first row it appeared on. */
  name: string
  occurrences: DuplicateName['occurrences']
}

function remember(
  byName: Map<string, NameGroup>,
  name: string,
  occurrence: DuplicateName['occurrences'][number]
) {
  const key = normaliseName(name)
  const group = byName.get(key) ?? { name, occurrences: [] }
  group.occurrences.push(occurrence)
  byName.set(key, group)
}
