import { describe, it, expect } from 'vitest'
import { matchCandidates, planChanges, type DbProduct } from '../../scripts/lib/matchCount.ts'
import type { CountCandidate } from '../../scripts/lib/parseCountSheet.ts'

/**
 * Pairing a counted row with the product it updates.
 *
 * The failure mode here is silent: a row matched to the wrong product writes a
 * plausible number into the ledger and nothing looks broken afterwards. So the
 * rule is that a match must be supported by evidence in both the file and the
 * database, and anything else is skipped and reported.
 */

let seq = 0
function candidate(over: Partial<CountCandidate> = {}): CountCandidate {
  seq += 1
  return {
    sheet: 'Drinks',
    row: seq,
    name: 'Titos',
    section: 'Liquor- Big bottles',
    column: 'F',
    quantity: 10,
    ...over
  }
}

function product(over: Partial<DbProduct> = {}): DbProduct {
  return {
    id: `p${Math.random().toString(36).slice(2, 8)}`,
    name: 'Titos',
    category: 'Liquor- Big bottles',
    current_stock: 0,
    ...over
  }
}

describe('matching by name', () => {
  it('takes a unique name match', () => {
    const p = product()
    const { resolved, rejected } = matchCandidates([candidate()], [p])
    expect(rejected).toEqual([])
    expect(resolved[0]!.product.id).toBe(p.id)
  })

  it('reports a name the app does not have, and never creates it', () => {
    // The file has new products in it — Rumple Minze variants, Goodboy
    // Blackberry. Adding structure is explicitly not this script's job.
    const { resolved, rejected } = matchCandidates(
      [candidate({ name: 'Goodboy- Blackberry', quantity: 88 })],
      [product()]
    )
    expect(resolved).toEqual([])
    expect(rejected[0]).toMatchObject({ reason: 'unmatched' })
  })

  it('ignores case and spacing differences in the name', () => {
    const p = product({ name: 'El Jimador' })
    const { resolved } = matchCandidates([candidate({ name: 'el jimador ' })], [p])
    expect(resolved[0]!.product.id).toBe(p.id)
  })
})

describe('when one name means two products', () => {
  it('separates them by section when the app agrees', () => {
    // Eight spirits appear twice in the file, once as a big bottle and once as
    // an individual shooter. The section heading is real data in the file, and
    // the category is real data in the app; matching them narrows honestly.
    const big = product({ name: 'Titos', category: 'Liquor- Big bottles', current_stock: 200 })
    const shot = product({ name: 'Titos', category: 'Liquor- Shooters', current_stock: 0 })

    const { resolved } = matchCandidates(
      [
        candidate({ name: 'Titos', section: 'Liquor- Big bottles', quantity: 108 }),
        candidate({ name: 'Titos', section: 'Liquor- Shooters', quantity: 332 })
      ],
      [big, shot]
    )

    expect(resolved).toHaveLength(2)
    expect(resolved.find((r) => r.product.id === big.id)!.candidate.quantity).toBe(108)
    expect(resolved.find((r) => r.product.id === shot.id)!.candidate.quantity).toBe(332)
  })

  it('skips both when the section cannot separate them', () => {
    // Two rows, same name, same section. Nothing distinguishes them, so
    // guessing which count belongs to the product is the wrong move.
    const p = product({ name: 'Crown Royal- Apple' })
    const { resolved, rejected } = matchCandidates(
      [
        candidate({ name: 'Crown Royal- Apple', quantity: 11 }),
        candidate({ name: 'Crown Royal- Apple', quantity: 6 })
      ],
      [p]
    )

    expect(resolved).toEqual([])
    expect(rejected.map((r) => r.reason)).toEqual(['ambiguous', 'ambiguous'])
  })

  it('never lets two rows target one product', () => {
    // apply_count refuses a duplicated product outright; catching it here is
    // what lets the report explain why.
    const p = product({ name: 'Titos', category: 'Liquor- Big bottles' })
    const { resolved } = matchCandidates(
      [
        candidate({ name: 'Titos', section: 'Liquor- Big bottles', quantity: 108 }),
        candidate({ name: 'Titos', section: 'Liquor- Shooters- indiv', quantity: 332 })
      ],
      [p]
    )

    expect(resolved).toHaveLength(1)
    expect(new Set(resolved.map((r) => r.product.id)).size).toBe(resolved.length)
  })

  it('applies the row whose section the app agrees with, and reports the other', () => {
    // The app holds one "Titos", a big bottle. The shooter row has nothing to
    // update — that product is not set up yet — so it is reported rather than
    // being allowed to overwrite the bottle count with 332.
    const p = product({ name: 'Titos', category: 'Liquor- Big bottles', current_stock: 200 })
    const { resolved, rejected } = matchCandidates(
      [
        candidate({ name: 'Titos', section: 'Liquor- Big bottles', quantity: 108 }),
        candidate({ name: 'Titos', section: 'Liquor- Shooters- indiv', quantity: 332 })
      ],
      [p]
    )

    expect(resolved[0]!.candidate.quantity).toBe(108)
    expect(rejected[0]).toMatchObject({ reason: 'no-counterpart' })
    expect(rejected[0]!.candidate.quantity).toBe(332)
  })

  it('skips both when neither section matches the app', () => {
    const p = product({ name: 'Titos', category: 'Liquor- Big bottles' })
    const { resolved, rejected } = matchCandidates(
      [
        candidate({ name: 'Titos', section: 'Beer', quantity: 1 }),
        candidate({ name: 'Titos', section: 'Other Alc', quantity: 2 })
      ],
      [p]
    )
    expect(resolved).toEqual([])
    expect(rejected.map((r) => r.reason)).toEqual(['ambiguous', 'ambiguous'])
  })
})

describe('planning what to write', () => {
  it('writes nothing for a count that already agrees', () => {
    const p = product({ current_stock: 24 })
    const { resolved } = matchCandidates([candidate({ quantity: 24 })], [p])
    const { changes, unchanged } = planChanges(resolved)

    expect(changes).toEqual([])
    expect(unchanged).toHaveLength(1)
  })

  it('records the drift in both directions', () => {
    const down = product({ name: 'Titos', current_stock: 200 })
    const up = product({ name: 'Tonic Water', current_stock: 0 })

    const { resolved } = matchCandidates(
      [
        candidate({ name: 'Titos', quantity: 108 }),
        candidate({ name: 'Tonic Water', quantity: 43 })
      ],
      [down, up]
    )
    const { changes } = planChanges(resolved)

    expect(changes.map((c) => [c.from, c.to, c.delta])).toEqual([
      [200, 108, -92],
      [0, 43, 43]
    ])
  })

  it('is idempotent: replanning against the applied values changes nothing', () => {
    // What makes a second run write nothing at all, rather than writing
    // observations of nothing having happened.
    const p = product({ current_stock: 200 })
    const first = planChanges(matchCandidates([candidate({ quantity: 108 })], [p]).resolved)
    expect(first.changes).toHaveLength(1)

    const after = { ...p, current_stock: first.changes[0]!.to }
    const second = planChanges(matchCandidates([candidate({ quantity: 108 })], [after]).resolved)
    expect(second.changes).toEqual([])
  })
})
