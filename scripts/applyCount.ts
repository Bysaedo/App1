/**
 * Applies a partial weekly count from an updated spreadsheet.
 *
 * This is an UPDATE, not an import, and it is kept away from seed.ts for that
 * reason. The seed builds structure — categories, suppliers, products, units —
 * from a file laid out one way. This reads one column out of a file laid out
 * another way, and changes nothing but stock.
 *
 * What it will not do, however tempting the file makes it look: create a
 * product, a category or a supplier; rename anything; delete anything; touch a
 * par level or a supplier assignment. The file contains new product rows and is
 * missing one that exists in the app. All of that is reported and ignored.
 *
 * Stock is written through apply_count, so every change becomes a 'counted'
 * ledger transaction carrying the DRIFT between what the books believed and
 * what was on the shelf. products.current_stock is never written directly — the
 * database refuses it, and the refusal is correct.
 *
 * Only products whose count DIFFERS are sent. A count that already agrees is
 * left out entirely, which is what makes a second run write nothing at all
 * rather than filling the counts table with observations of nothing happening.
 *
 * Usage:
 *   node --env-file=.env.local scripts/applyCount.ts --org-name "Pine Hollow"
 *   node --env-file=.env.local scripts/applyCount.ts --org-name "Pine Hollow" --apply
 *
 * Dry run is the DEFAULT. Nothing is written without --apply.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { parseCountSheets, type ParsedCountSheet, type SheetInput } from './lib/parseCountSheet.ts'
import {
  matchCandidates,
  planChanges,
  type Change,
  type DbProduct,
  type MatchResult,
  type RejectReason,
  type Resolved
} from './lib/matchCount.ts'
import type { Database } from '../types/database.types.ts'

type Client = SupabaseClient<Database>

interface Args {
  file: string
  org: string | null
  orgName: string | null
  apply: boolean
  report: string
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? (argv[i + 1] ?? null) : null
  }
  return {
    file: get('--file') ?? 'data/Inventory (1).xlsx',
    org: get('--org'),
    orgName: get('--org-name'),
    // Writing is opt-in. --dry-run is accepted and is also what happens anyway.
    apply: argv.includes('--apply'),
    report: get('--report') ?? 'count-report.txt'
  }
}

function requireEnv(name: string): string {
  const value = process.env[name]
  if (value && value.trim()) return value.trim()
  throw new Error(
    `Missing ${name}. This writes stock across the organization, so it needs the service role key — set ${name} in the env file passed with --env-file.`
  )
}

/** Reads the workbook into the shape the parser takes, preserving formula flags. */
function readWorkbook(path: string): SheetInput[] {
  const workbook = XLSX.read(readFileSync(path), { cellFormula: true })
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name]!
    const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1')
    const rows: SheetInput['rows'] = []
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row: SheetInput['rows'][number] = []
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })]
        row.push({ value: cell ? (cell.v as string | number) : null, formula: Boolean(cell?.f) })
      }
      rows.push(row)
    }
    return { name, rows }
  })
}

function buildReport(
  parsed: ParsedCountSheet,
  match: MatchResult,
  plan: { changes: Change[]; unchanged: Resolved[] },
  context: { file: string; org: string; apply: boolean }
): string {
  const out: string[] = []
  const line = (text = '') => out.push(text)
  const rule = () => line('-'.repeat(78))

  line(`KitchenOps — weekly count applied from a spreadsheet`)
  line(`file          ${context.file}`)
  line(`organization  ${context.org}`)
  line(`mode          ${context.apply ? 'APPLY (writing)' : 'DRY RUN (nothing written)'}`)
  line(`generated     ${new Date().toISOString()}`)
  line()

  rule()
  line('WHERE THE COUNT WAS READ FROM')
  rule()
  line("The count column is resolved per section, from that section's own header")
  line('row, because the columns are not consistent across this file.')
  line()
  for (const section of parsed.sections) {
    const where = section.column ? `column ${section.column}` : 'no Current stock column — skipped'
    line(
      `  ${section.sheet.padEnd(12)} row ${String(section.row).padStart(3)}  ${section.name.padEnd(26)} ${where}`
    )
  }
  line()

  rule()
  line(`STOCK CHANGES — ${plan.changes.length}`)
  rule()
  if (plan.changes.length === 0) {
    line('  Nothing to change. Every counted product already matches the app.')
  } else {
    for (const change of plan.changes) {
      const arrow = `${change.from} -> ${change.to}`
      const drift = change.delta > 0 ? `+${change.delta}` : String(change.delta)
      line(
        `  ${change.product.name.padEnd(34)} ${arrow.padStart(16)}   drift ${drift.padStart(7)}   [${change.candidate.sheet} ${change.candidate.column}${change.candidate.row}]`
      )
    }
  }
  line()

  rule()
  line(`COUNTED, ALREADY CORRECT — ${plan.unchanged.length}`)
  rule()
  line('  Counted in the sheet and already matching the app. No ledger row is')
  line('  written for these; a transaction of zero says nothing.')
  for (const entry of plan.unchanged) {
    line(`  ${entry.product.name.padEnd(34)} ${String(entry.product.current_stock).padStart(8)}`)
  }
  line()

  const byReason = (reason: RejectReason) => match.rejected.filter((r) => r.reason === reason)

  rule()
  line(`COUNTED BUT NOT MATCHED — ${byReason('unmatched').length}`)
  rule()
  line('  In the file with a count, but no product of that name in the app.')
  line('  NOT created — this script never adds structure.')
  for (const entry of byReason('unmatched')) {
    line(
      `  ${entry.candidate.name.padEnd(34)} counted ${String(entry.candidate.quantity).padStart(6)}   [${entry.candidate.sheet} ${entry.candidate.column}${entry.candidate.row}, section "${entry.candidate.section}"]`
    )
  }
  line()

  rule()
  line(`AMBIGUOUS — SKIPPED — ${byReason('ambiguous').length}`)
  rule()
  line('  The file names one product more than once and nothing separates the')
  line('  rows. Guessing which count belongs to it is exactly the wrong move.')
  for (const entry of byReason('ambiguous')) {
    line(
      `  ${entry.candidate.name.padEnd(34)} counted ${String(entry.candidate.quantity).padStart(6)}   row ${entry.candidate.row}`
    )
    line(`      ${entry.detail}`)
  }
  line()

  rule()
  line(`COUNTED IN A SECTION WITH NO PRODUCT — ${byReason('no-counterpart').length}`)
  rule()
  line('  The name exists in the app, but under a different section, and the row')
  line('  from THAT section is the one being applied. These are products the')
  line('  venue has started counting that are not set up in the app yet.')
  for (const entry of byReason('no-counterpart')) {
    line(
      `  ${entry.candidate.name.padEnd(34)} counted ${String(entry.candidate.quantity).padStart(6)}   [section "${entry.candidate.section}", row ${entry.candidate.row}]`
    )
    line(`      ${entry.detail}`)
  }
  line()

  rule()
  line(`REPEATED NAMES IN THE FILE — ${parsed.duplicates.length}`)
  rule()
  for (const duplicate of parsed.duplicates) {
    line(`  ${duplicate.name}`)
    for (const occurrence of duplicate.occurrences) {
      line(
        `      ${occurrence.sheet} row ${String(occurrence.row).padStart(3)}  section "${occurrence.section}"  count ${occurrence.quantity ?? 'blank'}`
      )
    }
  }
  line()

  const skippedByReason = new Map<string, number>()
  for (const entry of parsed.skipped) {
    skippedByReason.set(entry.reason, (skippedByReason.get(entry.reason) ?? 0) + 1)
  }

  rule()
  line(`NOT COUNTED — LEFT COMPLETELY UNTOUCHED — ${parsed.skipped.length}`)
  rule()
  line('  A blank is "not counted yet", never zero. None of these products was')
  line('  read, written, or included in the count sent to the database.')
  for (const [reason, count] of [...skippedByReason].sort()) {
    const explanation =
      reason === 'blank'
        ? 'blank in the count column'
        : reason === 'no-count-column'
          ? 'section has no Current stock column at all'
          : reason === 'before-any-section'
            ? 'sheet title line above the first header'
            : reason === 'unreadable'
              ? 'count column held something that is not a number'
              : reason === 'negative'
                ? 'count column held a negative quantity'
                : 'count column held a formula rather than an observation'
    line(`  ${String(count).padStart(4)}  ${reason.padEnd(20)} ${explanation}`)
  }
  const notable = parsed.skipped.filter(
    (entry) =>
      entry.reason === 'unreadable' || entry.reason === 'negative' || entry.reason === 'derived'
  )
  if (notable.length) {
    line()
    line('  Worth a look:')
    for (const entry of notable) {
      line(`    ${entry.sheet} row ${entry.row}  ${entry.name} — ${entry.detail}`)
    }
  }
  line()

  return out.join('\n')
}

async function resolveOrganization(
  client: Client,
  args: Args
): Promise<{ id: string; name: string }> {
  if (args.org) {
    const { data, error } = await client
      .from('organizations')
      .select('id, name')
      .eq('id', args.org)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error(`No organization with id ${args.org}.`)
    return data
  }

  const { data, error } = await client.from('organizations').select('id, name').order('created_at')
  if (error) throw new Error(error.message)
  const organizations = data ?? []

  if (args.orgName) {
    const wanted = organizations.filter((o) => o.name.toLowerCase() === args.orgName!.toLowerCase())
    if (wanted.length === 1) return wanted[0]!
    throw new Error(
      wanted.length === 0
        ? `No organization named "${args.orgName}".`
        : `${wanted.length} organizations are named "${args.orgName}". Pass --org <uuid>.`
    )
  }

  // Never pick one for the user. The local stack has test organizations in it,
  // and a hosted database could grow a second venue; guessing would write a
  // venue's count into somebody else's inventory.
  if (organizations.length === 1) return organizations[0]!
  throw new Error(
    `${organizations.length} organizations exist. Pass --org <uuid> or --org-name "<name>" so this cannot go to the wrong one.`
  )
}

async function loadProducts(client: Client, organizationId: string): Promise<DbProduct[]> {
  const { data, error } = await client
    .from('products')
    .select('id, name, current_stock, category:categories!products_category_fkey(name)')
    .eq('organization_id', organizationId)
    .order('name')
  if (error) throw new Error(error.message)

  return (data ?? []).map((row) => {
    const category = row.category as unknown as { name: string } | null
    return {
      id: row.id,
      name: row.name,
      category: category?.name ?? null,
      current_stock: Number(row.current_stock)
    }
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  const url = requireEnv('SUPABASE_URL')
  const key = requireEnv('SUPABASE_SERVICE_KEY')
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  })

  const organization = await resolveOrganization(client, args)
  const parsed = parseCountSheets(readWorkbook(args.file))
  const products = await loadProducts(client, organization.id)

  const match = matchCandidates(parsed.candidates, products)
  const plan = planChanges(match.resolved)

  const report = buildReport(parsed, match, plan, {
    file: args.file,
    org: `${organization.name} (${organization.id})`,
    apply: args.apply
  })
  writeFileSync(args.report, report, 'utf8')
  console.log(report)

  console.log('='.repeat(78))
  console.log(
    `counted rows ${parsed.candidates.length}  ->  ${plan.changes.length} to change, ` +
      `${plan.unchanged.length} already correct, ${match.rejected.length} not applied`
  )
  console.log(`report written to ${args.report}`)

  if (!args.apply) {
    console.log('\nDRY RUN — nothing was written. Re-run with --apply to write these changes.')
    return
  }

  if (plan.changes.length === 0) {
    // The idempotent case: a second run has nothing to say, so it says nothing
    // to the database either. Calling apply_count with the unchanged rows would
    // still record observations, which is not "writes nothing".
    console.log('\nNothing differs from what the app already holds. No count was sent.')
    return
  }

  const { data, error } = await client.rpc('apply_count', {
    p_organization_id: organization.id,
    p_counts: plan.changes.map((change) => ({
      product_id: change.product.id,
      counted_qty: change.to
    })) as never
  })
  if (error) throw new Error(`apply_count failed: ${error.message}`)

  const result = data as unknown as { products_counted: number; adjustments_written: number }
  console.log(
    `\nApplied. ${result.products_counted} products counted, ` +
      `${result.adjustments_written} ledger transactions written.`
  )
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
