import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEMO_DATA } from '../../scripts/lib/demoData.ts'
import { stableId } from '../../scripts/lib/stableId.ts'
import { DEMO_ORG_ID, DEMO_ORG_NAME, isDemoOrganization } from '../../app/utils/demo'
import { stockStatus } from '../../app/utils/stock'

/**
 * Demo Kitchen's starting state.
 *
 * Two kinds of check. The shape checks make sure a guest lands somewhere worth
 * exploring: enough products, some low, some out, real orders. The provenance
 * checks make sure none of it came from the pilot venue, which is the rule that
 * matters most here: the demo shares a database with the venue, and its data
 * is shown to anyone.
 */

const { categories, suppliers, products, orders } = DEMO_DATA

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The values products.stock_unit accepts (core schema check constraint). */
const STOCK_UNITS = ['each', 'bottle', 'can', 'bag', 'box', 'case', 'tub', 'loaf']

describe('stableId', () => {
  it('gives the same well-formed UUID for the same key', () => {
    expect(stableId('product:x')).toBe(stableId('product:x'))
    expect(stableId('product:x')).toMatch(UUID)
    expect(stableId('product:x')).not.toBe(stableId('product:y'))
  })

  it('has not changed algorithm', () => {
    // Pinned. If this fails, every demo row already in a database stops being
    // recognised as a demo row, and the next reset would treat all of them as
    // visitor-made. Change the algorithm only together with a migration plan.
    expect(stableId('product:house-vodka')).toBe('7e2c3917-aa75-5bc8-86dc-d20e4d0bbccf')
  })
})

describe('Demo Kitchen organization', () => {
  it('has a fixed id and name', () => {
    expect(DEMO_ORG_ID).toMatch(UUID)
    expect(DEMO_ORG_NAME).toBe('Demo Kitchen')
  })

  it('isDemoOrganization matches only the demo id', () => {
    expect(isDemoOrganization(DEMO_ORG_ID)).toBe(true)
    expect(isDemoOrganization(stableId('organization:other'))).toBe(false)
    expect(isDemoOrganization('')).toBe(false)
    expect(isDemoOrganization(null)).toBe(false)
    expect(isDemoOrganization(undefined)).toBe(false)
  })
})

describe('demo data shape', () => {
  it('has three top-level areas with sub-groups', () => {
    const top = categories.filter((c) => c.parentId === null)
    expect(top.map((c) => c.name)).toEqual(['Drinks', 'Food', 'Dry storage'])
    for (const area of top) {
      expect(categories.some((c) => c.parentId === area.id)).toBe(true)
    }
  })

  it('has six suppliers and around forty products', () => {
    expect(suppliers).toHaveLength(6)
    expect(products.length).toBeGreaterThanOrEqual(35)
    expect(products.length).toBeLessThanOrEqual(45)
  })

  it('gives every row a unique id', () => {
    const ids = [
      DEMO_ORG_ID,
      ...categories.map((c) => c.id),
      ...suppliers.map((s) => s.id),
      ...products.map((p) => p.id),
      ...orders.map((o) => o.id),
      ...orders.flatMap((o) => o.lines.map((l) => l.id))
    ]
    for (const id of ids) expect(id).toMatch(UUID)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives every product and supplier a unique name', () => {
    expect(new Set(products.map((p) => p.name)).size).toBe(products.length)
    expect(new Set(suppliers.map((s) => s.name)).size).toBe(suppliers.length)
  })

  it('points every product at a demo category and supplier', () => {
    const categoryIds = new Set(categories.map((c) => c.id))
    const supplierIds = new Set(suppliers.map((s) => s.id))
    for (const p of products) {
      expect(categoryIds.has(p.categoryId), p.name).toBe(true)
      expect(supplierIds.has(p.supplierId), p.name).toBe(true)
    }
  })

  it('only uses values the database accepts', () => {
    for (const p of products) {
      expect(STOCK_UNITS, p.name).toContain(p.stockUnit)
      expect(p.parMin, p.name).toBeGreaterThanOrEqual(0)
      expect(p.parMax, p.name).toBeGreaterThanOrEqual(p.parMin)
      // apply_count refuses a negative count.
      expect(p.targetStock, p.name).toBeGreaterThanOrEqual(0)
      for (const size of [p.packSize, p.bottleSizeMl, p.pourSizeOz]) {
        if (size !== null) expect(size, p.name).toBeGreaterThan(0)
      }
    }
    for (const s of suppliers) expect(['phone', 'email', 'rep']).toContain(s.orderMethod)
  })

  it('starts with some products low and some out, judged by the app’s own rule', () => {
    const statuses = products.map((p) =>
      stockStatus({ current_stock: p.targetStock, par_min: p.parMin, par_max: p.parMax })
    )
    expect(statuses.filter((s) => s === 'low').length).toBeGreaterThanOrEqual(4)
    expect(statuses.filter((s) => s === 'out').length).toBeGreaterThanOrEqual(2)
    // Mostly in stock, or the demo reads as a venue in crisis.
    expect(statuses.filter((s) => s === 'in-stock').length).toBeGreaterThan(products.length / 2)
  })
})

describe('demo orders', () => {
  const productById = new Map(products.map((p) => [p.id, p]))

  it('has past deliveries, one of them short, and one order to receive', () => {
    const received = orders.filter((o) => o.status === 'received')
    const placed = orders.filter((o) => o.status === 'placed')
    expect(received.length).toBeGreaterThanOrEqual(2)
    expect(placed).toHaveLength(1)

    const short = received.flatMap((o) => o.lines).filter((l) => l.receivedQty! < l.orderedQty)
    expect(short.length).toBeGreaterThanOrEqual(1)
  })

  it('records received quantities only on received orders', () => {
    for (const order of orders) {
      for (const line of order.lines) {
        if (order.status === 'received') {
          expect(line.receivedQty, line.key).not.toBeNull()
          expect(line.receivedQty!, line.key).toBeGreaterThanOrEqual(0)
        } else {
          expect(line.receivedQty, line.key).toBeNull()
        }
      }
      expect(order.receivedDaysAgo === null, order.key).toBe(order.status === 'placed')
    }
  })

  it('places each order with one supplier, for that supplier’s products', () => {
    for (const order of orders) {
      expect(order.lines.length, order.key).toBeGreaterThan(0)
      const productIds = order.lines.map((l) => l.productId)
      // purchase_order_lines is unique on (order, product).
      expect(new Set(productIds).size, order.key).toBe(productIds.length)
      for (const line of order.lines) {
        const product = productById.get(line.productId)
        expect(product, line.key).toBeDefined()
        expect(product!.supplierId, line.key).toBe(order.supplierId)
      }
    }
  })

  it('dates every delivery after its order, in the past', () => {
    for (const order of orders) {
      expect(order.placedDaysAgo, order.key).toBeGreaterThan(0)
      if (order.receivedDaysAgo !== null) {
        expect(order.receivedDaysAgo, order.key).toBeGreaterThan(0)
        expect(order.receivedDaysAgo, order.key).toBeLessThan(order.placedDaysAgo)
      }
    }
  })
})

describe('demo data provenance', () => {
  it('names nothing from the pilot venue', () => {
    // The venue's name and the suppliers it uses (see SUPPLIERS in
    // scripts/seed.ts). Matched case-insensitively anywhere in the data.
    const denylist = ['pine hollow', 'greco', 'holiday', 'pepsi', 'production']
    const everything = JSON.stringify({ DEMO_ORG_NAME, DEMO_DATA }).toLowerCase()
    for (const word of denylist) expect(everything, word).not.toContain(word)
  })

  it('reads no files and imports none of the spreadsheet code', () => {
    // Every demo source file, including ones added later: anything under
    // scripts/ whose name starts with "demo", plus the files they share.
    const root = fileURLToPath(new URL('../../', import.meta.url))
    const demoFiles = [
      ...readdirSync(join(root, 'scripts'))
        .filter((f) => f.startsWith('demo'))
        .map((f) => join('scripts', f)),
      ...readdirSync(join(root, 'scripts/lib'))
        .filter((f) => f.startsWith('demo'))
        .map((f) => join('scripts/lib', f)),
      'scripts/lib/stableId.ts',
      'app/utils/demo.ts'
    ]
    expect(demoFiles).toContain(join('scripts/lib', 'demoData.ts'))

    const forbidden: Array<[RegExp, string]> = [
      [/['"`][^'"`\n]*\bdata\//, 'a path into data/'],
      [/\.xlsx\b|['"]xlsx['"]/, 'the xlsx library or a spreadsheet file'],
      [/parseInventory|parseCountSheet|matchCount/, 'the spreadsheet parsers'],
      [/['"](node:)?fs(\/promises)?['"]/, 'the file system']
    ]

    for (const file of demoFiles) {
      const source = readFileSync(join(root, file), 'utf8')
      for (const [pattern, what] of forbidden) {
        expect(pattern.test(source), `${file} must not use ${what}`).toBe(false)
      }
    }
  })
})
