/**
 * Pairing counted spreadsheet rows with the products they update.
 *
 * Pure, like parseCountSheet.ts and for the same reason: this is where a wrong
 * answer is silent. A row matched to the wrong product writes a plausible
 * number into the ledger and nothing anywhere looks broken.
 */
import { normaliseName, type CountCandidate } from './parseCountSheet.ts'

export interface DbProduct {
  id: string
  name: string
  category: string | null
  current_stock: number
}

/** A candidate paired with the product it will update. */
export interface Resolved {
  candidate: CountCandidate
  product: DbProduct
}

export type RejectReason = 'unmatched' | 'ambiguous' | 'no-counterpart'

export interface Rejected {
  candidate: CountCandidate
  reason: RejectReason
  detail: string
}

export interface MatchResult {
  resolved: Resolved[]
  rejected: Rejected[]
}

/**
 * Pairs counted rows with products, refusing to guess.
 *
 * Name is the primary key, as instructed. Where a name is not unique the
 * section heading is used to narrow it — and only ever to NARROW, never to
 * invent a match that the name alone did not already support. The section is
 * real data sitting in the file, and matching it against the product's category
 * uses information both sides already agree on.
 *
 * That distinction matters most on the eight spirits that appear twice, once
 * under "Liquor- Big bottles" and once under "Liquor- Shooters- indiv". The
 * database holds one product for each name, in Liquor- Big bottles. Matching on
 * name alone would make both rows fight over it and both would have to be
 * dropped, losing eight real counts. With the section, the big-bottle row lands
 * and the shooter row is reported as having nothing to update — which is the
 * truth: the venue has started counting individual shooters that are not set up
 * in the app yet, and creating them is explicitly not this script's job.
 *
 * Where the section cannot separate them — "Crown Royal- Apple", listed twice
 * in the same section — nothing separates them, and both are skipped.
 */
export function matchCandidates(
  candidates: readonly CountCandidate[],
  products: readonly DbProduct[]
): MatchResult {
  const byName = new Map<string, DbProduct[]>()
  for (const product of products) {
    const key = normaliseName(product.name)
    byName.set(key, [...(byName.get(key) ?? []), product])
  }

  const rejected: Rejected[] = []
  const tentative: Resolved[] = []

  for (const candidate of candidates) {
    const matches = byName.get(normaliseName(candidate.name)) ?? []

    if (matches.length === 0) {
      rejected.push({
        candidate,
        reason: 'unmatched',
        detail: 'No product of that name exists. Not created.'
      })
      continue
    }

    if (matches.length === 1) {
      tentative.push({ candidate, product: matches[0]! })
      continue
    }

    const inSection = matches.filter(
      (product) =>
        product.category && normaliseName(product.category) === normaliseName(candidate.section)
    )
    if (inSection.length === 1) {
      tentative.push({ candidate, product: inSection[0]! })
      continue
    }
    rejected.push({
      candidate,
      reason: 'ambiguous',
      detail: `${matches.length} products share this name and the section does not separate them.`
    })
  }

  // Two rows pointing at one product would reconcile against the first delta
  // and then again against the second. apply_count refuses it outright; this
  // catches it earlier, where the reason can be explained.
  const resolved: Resolved[] = []
  const contenders = new Map<string, Resolved[]>()
  for (const entry of tentative) {
    contenders.set(entry.product.id, [...(contenders.get(entry.product.id) ?? []), entry])
  }

  for (const group of contenders.values()) {
    if (group.length === 1) {
      resolved.push(group[0]!)
      continue
    }

    const inSection = group.filter(
      (entry) =>
        entry.product.category &&
        normaliseName(entry.product.category) === normaliseName(entry.candidate.section)
    )

    if (inSection.length === 1) {
      const winner = inSection[0]!
      resolved.push(winner)
      for (const entry of group) {
        if (entry === winner) continue
        rejected.push({
          candidate: entry.candidate,
          reason: 'no-counterpart',
          detail: `Name matches "${entry.product.name}" in ${entry.product.category}, which row ${winner.candidate.row} already counts. No product exists for this section.`
        })
      }
      continue
    }

    for (const entry of group) {
      rejected.push({
        candidate: entry.candidate,
        reason: 'ambiguous',
        detail: `Rows ${group.map((g) => g.candidate.row).join(', ')} all name the same product. Cannot tell which count belongs to it.`
      })
    }
  }

  resolved.sort((a, b) => a.candidate.row - b.candidate.row)
  rejected.sort((a, b) => a.candidate.row - b.candidate.row)
  return { resolved, rejected }
}

export interface Change {
  product: DbProduct
  candidate: CountCandidate
  from: number
  to: number
  delta: number
}

/** Splits matched rows into what actually moves and what already agrees. */
export function planChanges(resolved: readonly Resolved[]): {
  changes: Change[]
  unchanged: Resolved[]
} {
  const changes: Change[] = []
  const unchanged: Resolved[] = []

  for (const entry of resolved) {
    const from = Number(entry.product.current_stock)
    const to = entry.candidate.quantity
    if (from === to) {
      unchanged.push(entry)
      continue
    }
    changes.push({ product: entry.product, candidate: entry.candidate, from, to, delta: to - from })
  }

  return { changes, unchanged }
}
