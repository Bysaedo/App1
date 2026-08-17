/**
 * Imports the pilot venue's spreadsheet into the database.
 *
 * Re-runnable. Structure (categories, suppliers, products) is matched on name
 * and updated in place, and stock is applied through the apply_count RPC, which
 * writes the DIFFERENCE between the sheet and what the ledger already holds.
 * Running it twice therefore writes nothing the second time, rather than
 * doubling every quantity.
 *
 * Stock is never written to products.current_stock — that column is a cache the
 * database maintains, and writing it directly is refused by a trigger. Every
 * quantity here becomes a ledger transaction, same as any other stock movement.
 *
 * Usage:
 *   npm run seed:local                 -- against the local Supabase stack
 *   npm run seed                       -- against whatever .env points at
 *   node --env-file=.env scripts/seed.ts --dry-run
 *   node --env-file=.env scripts/seed.ts --skip-stock
 *   node --env-file=.env scripts/seed.ts --org <uuid>
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { parseSheet, type Issue, type ParsedProduct, type SheetRow } from './lib/parseInventory.ts'
import type { Database } from '../types/database.types.ts'

/**
 * Suppliers the venue actually uses.
 *
 * Only Greco appears as a per-row assignment in the sheet; Holiday is mentioned
 * once in a free-text note, and Pepsi and Production do not appear as suppliers
 * at all (Pepsi is there only as a product name). All four are created because
 * the venue names them as real suppliers, but products are ONLY assigned where
 * a cell names one exactly — inferring the rest would be inventing supply
 * relationships the sheet does not state.
 */
const SUPPLIERS = ['Greco', 'Holiday', 'Pepsi', 'Production']

type Client = SupabaseClient<Database>

interface Args {
  file: string
  org: string | null
  orgName: string | null
  createOrg: string | null
  dryRun: boolean
  skipStock: boolean
  report: string
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? (argv[i + 1] ?? null) : null
  }
  return {
    file: get('--file') ?? 'data/Inventory.xlsx',
    org: get('--org'),
    orgName: get('--org-name'),
    createOrg: get('--create-org'),
    dryRun: argv.includes('--dry-run'),
    skipStock: argv.includes('--skip-stock'),
    report: get('--report') ?? 'seed-report.txt'
  }
}

function requireEnv(name: string, ...fallbacks: string[]): string {
  for (const key of [name, ...fallbacks]) {
    const value = process.env[key]
    if (value && value.trim()) return value.trim()
  }
  throw new Error(
    `Missing ${name}. Seeding writes across the whole organization, so it needs the service role key — set ${name} in the env file you are passing with --env-file.`
  )
}

// ---------------------------------------------------------------------------

function readWorkbook(path: string) {
  const buffer = readFileSync(path)
  // cellStyles is what makes heading detection possible: this sheet marks its
  // headings with a background fill and nothing else.
  const workbook = XLSX.read(buffer, { cellStyles: true, cellDates: true })

  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name]!
    const values = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: null
    })

    const rows: SheetRow[] = values.map((row, index) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: index, c: 0 })] as
        { s?: { patternType?: string; fgColor?: { rgb?: string } } } | undefined
      const fill = cell?.s?.patternType === 'solid' ? (cell.s.fgColor?.rgb ?? null) : null
      return { index, values: row, fill }
    })

    return { name, rows }
  })
}

// ---------------------------------------------------------------------------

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

  // Explicit rather than implicit: creating an organization silently when none
  // is found would quietly make a second one on a hosted database that already
  // has the real venue in it.
  if (args.createOrg) {
    const existing = organizations.find(
      (o) => o.name.toLowerCase() === args.createOrg!.toLowerCase()
    )
    if (existing) return existing

    const { data: fresh, error: createError } = await client
      .from('organizations')
      .insert({ name: args.createOrg })
      .select('id, name')
      .single()
    if (createError) throw new Error(createError.message)
    console.log(`Created organization "${fresh.name}"`)
    return fresh
  }

  if (args.orgName) {
    const match = organizations.find((o) => o.name.toLowerCase() === args.orgName!.toLowerCase())
    if (!match) throw new Error(`No organization named "${args.orgName}".`)
    return match
  }

  if (organizations.length === 1) return organizations[0]!
  if (organizations.length === 0) {
    throw new Error('There are no organizations yet. Create one before seeding.')
  }
  throw new Error(
    `There are ${organizations.length} organizations; choose one with --org <uuid>:\n` +
      organizations.map((o) => `  ${o.id}  ${o.name}`).join('\n')
  )
}

/** Reads a row by name, inserting it only if it is missing. */
async function findOrCreate<T extends { id: string }>(
  client: Client,
  table: 'categories' | 'suppliers',
  match: Record<string, string | null>,
  insert: Record<string, unknown>
): Promise<T> {
  let query = client.from(table).select('id').limit(1)
  for (const [column, value] of Object.entries(match)) {
    query = value === null ? query.is(column, null) : query.eq(column, value)
  }

  const { data: existing, error: findError } = await query.maybeSingle()
  if (findError) throw new Error(`${table}: ${findError.message}`)
  if (existing) return existing as T

  const { data: created, error: insertError } = await client
    .from(table)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic helper over two tables
    .insert(insert as any)
    .select('id')
    .single()
  if (insertError) throw new Error(`${table}: ${insertError.message}`)
  return created as T
}

// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2))

  const url = requireEnv('SUPABASE_URL', 'NUXT_PUBLIC_SUPABASE_URL')
  const serviceKey = requireEnv('SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY')

  const client = createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  })

  console.log(`Reading ${args.file}`)
  const sheets = readWorkbook(args.file)

  const parsed = sheets.map((sheet) => parseSheet(sheet.name, sheet.rows, SUPPLIERS))
  const issues: Issue[] = parsed.flatMap((p) => p.issues)
  const products: ParsedProduct[] = parsed.flatMap((p) => p.products)

  console.log(
    `Parsed ${products.length} products across ${parsed.length} sheets, ` +
      `${parsed.reduce((n, p) => n + p.subCategories.length, 0)} sub-categories, ` +
      `${issues.length} issue(s) to review.`
  )

  const organization = await resolveOrganization(client, args)
  console.log(`Target organization: ${organization.name} (${organization.id})`)

  if (args.dryRun) {
    writeReport(args.report, organization.name, parsed, products, issues, true)
    console.log(`\nDry run — nothing was written. Report: ${args.report}`)
    return
  }

  // --- categories -----------------------------------------------------------
  const categoryIds = new Map<string, string>()

  for (const [sheetIndex, sheet] of parsed.entries()) {
    const top = await findOrCreate(
      client,
      'categories',
      { organization_id: organization.id, name: sheet.category, parent_id: null },
      {
        organization_id: organization.id,
        name: sheet.category,
        parent_id: null,
        sort_order: sheetIndex
      }
    )
    categoryIds.set(sheet.category, top.id)

    for (const [subIndex, sub] of sheet.subCategories.entries()) {
      const child = await findOrCreate(
        client,
        'categories',
        { organization_id: organization.id, name: sub, parent_id: top.id },
        {
          organization_id: organization.id,
          name: sub,
          parent_id: top.id,
          sort_order: subIndex
        }
      )
      categoryIds.set(`${sheet.category}/${sub}`, child.id)
    }
  }
  console.log(`Categories: ${categoryIds.size}`)

  // --- suppliers ------------------------------------------------------------
  const supplierIds = new Map<string, string>()
  for (const name of SUPPLIERS) {
    const supplier = await findOrCreate(
      client,
      'suppliers',
      { organization_id: organization.id, name },
      { organization_id: organization.id, name }
    )
    supplierIds.set(name, supplier.id)
  }
  console.log(`Suppliers: ${supplierIds.size}`)

  // --- products -------------------------------------------------------------
  const { data: existingRows, error: existingError } = await client
    .from('products')
    .select('id, name')
    .eq('organization_id', organization.id)
  if (existingError) throw new Error(existingError.message)

  const existingByName = new Map(
    (existingRows ?? []).map((row) => [row.name.toLowerCase(), row.id])
  )

  const productIds = new Map<string, string>()
  let created = 0
  let updated = 0

  for (const product of products) {
    const categoryKey = product.subCategory
      ? `${product.sheet}/${product.subCategory}`
      : product.sheet
    const fields = {
      organization_id: organization.id,
      name: product.name,
      category_id: categoryIds.get(categoryKey) ?? categoryIds.get(product.sheet) ?? null,
      supplier_id: product.supplier ? (supplierIds.get(product.supplier) ?? null) : null,
      stock_unit: product.stockUnit,
      pack_size: product.packSize
      // par_min and par_max are deliberately absent. The sheet carries no par
      // levels, so the seed has nothing to say about them — and writing them
      // would wipe any the manager has since filled in through the app.
    }

    const existingId = existingByName.get(product.name.toLowerCase())

    if (existingId) {
      const { error } = await client.from('products').update(fields).eq('id', existingId)
      if (error) throw new Error(`product "${product.name}": ${error.message}`)
      productIds.set(product.name, existingId)
      updated++
    } else {
      const { data, error } = await client.from('products').insert(fields).select('id').single()
      if (error) throw new Error(`product "${product.name}": ${error.message}`)
      productIds.set(product.name, data.id)
      created++
    }
  }
  console.log(`Products: ${created} created, ${updated} updated`)

  // --- stock ----------------------------------------------------------------
  if (args.skipStock) {
    console.log('Stock: skipped (--skip-stock)')
  } else {
    // Only products whose stock could actually be read. A product whose cell
    // said "Full" is left alone rather than being counted to zero — zeroing it
    // would destroy a real quantity the manager may have entered by hand.
    const counts = products
      .filter((p) => p.stock !== null)
      .map((p) => ({ product_id: productIds.get(p.name)!, counted_qty: p.stock! }))

    if (!counts.length) {
      console.log('Stock: nothing readable to apply')
    } else {
      // One call, one transaction. apply_count writes the delta against the
      // ledger, so a second run applies nothing.
      const { data, error } = await client.rpc('apply_count', {
        p_organization_id: organization.id,
        p_counts: counts as never
      })
      if (error) throw new Error(`applying stock: ${error.message}`)

      const summary = data as unknown as { products_counted: number; adjustments_written: number }
      console.log(
        `Stock: ${summary.products_counted} counted, ${summary.adjustments_written} ledger transaction(s) written` +
          (summary.adjustments_written === 0 ? ' (already up to date)' : '')
      )
    }
  }

  writeReport(args.report, organization.name, parsed, products, issues, false)
  console.log(`\nReport written to ${args.report}`)
  summarise(issues)
}

function summarise(issues: Issue[]) {
  if (!issues.length) {
    console.log('No parsing issues.')
    return
  }
  const byKind = new Map<string, number>()
  for (const issue of issues) byKind.set(issue.kind, (byKind.get(issue.kind) ?? 0) + 1)

  console.log('\nNeeds attention:')
  for (const [kind, count] of byKind) console.log(`  ${count.toString().padStart(4)}  ${kind}`)
}

function writeReport(
  path: string,
  organizationName: string,
  parsed: ReturnType<typeof parseSheet>[],
  products: ParsedProduct[],
  issues: Issue[],
  dryRun: boolean
) {
  const lines: string[] = []
  lines.push(`KitchenOps seed report — ${organizationName}`)
  lines.push(`Generated ${new Date().toISOString()}${dryRun ? '  (DRY RUN)' : ''}`)
  lines.push('')

  for (const sheet of parsed) {
    lines.push(`${sheet.category}: ${sheet.products.length} products`)
    for (const sub of sheet.subCategories) {
      const count = sheet.products.filter((p) => p.subCategory === sub).length
      lines.push(`    ${sub}  (${count})`)
    }
    const loose = sheet.products.filter((p) => !p.subCategory).length
    if (loose) lines.push(`    (directly under ${sheet.category})  (${loose})`)
  }

  const withStock = products.filter((p) => p.stock !== null).length
  lines.push('')
  lines.push(`Stock read for ${withStock} of ${products.length} products.`)
  lines.push('')

  const groups = new Map<string, Issue[]>()
  for (const issue of issues) {
    const list = groups.get(issue.kind) ?? []
    list.push(issue)
    groups.set(issue.kind, list)
  }

  const headings: Record<string, string> = {
    'unreadable-stock': 'Stock cells that could not be read — imported with no stock',
    'assumed-unit': 'Units the schema has no word for — nearest equivalent stored',
    'duplicate-product': 'Duplicate product names — only the first was imported',
    'unrecognised-note': 'Notes mentioning a supplier without assigning one',
    'empty-subcategory': 'Headings with no products beneath them',
    'highlighted-row': 'Rows highlighted in the spreadsheet — imported as normal products'
  }

  for (const [kind, list] of groups) {
    lines.push('')
    lines.push(`${headings[kind] ?? kind}  (${list.length})`)
    lines.push('-'.repeat(72))
    for (const issue of list) {
      const where = issue.row ? `${issue.sheet} row ${issue.row}` : issue.sheet
      lines.push(`  ${where.padEnd(24)} ${issue.product ?? ''}`)
      lines.push(`  ${' '.repeat(24)} ${issue.detail}`)
    }
  }

  if (!issues.length) lines.push('No parsing issues.')

  writeFileSync(path, lines.join('\n') + '\n', 'utf8')
}

main().catch((error) => {
  console.error(`\nSeed failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
