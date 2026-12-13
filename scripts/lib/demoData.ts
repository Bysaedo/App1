/**
 * Demo Kitchen's starting state: invented, not borrowed.
 *
 * Everything here is made up for the guest demo: supplier names, contacts,
 * products, quantities and orders. None of it comes from the pilot venue, and
 * this module reads no files at all, so it cannot pick anything up from the
 * venue's spreadsheets by accident. tests/unit/demoData.test.ts checks both.
 *
 * Product names are generic on purpose. Brand names would make the demo look
 * like it endorses someone; generic ones read as any bar's stock list.
 * Supplier phone numbers sit in the 555-0100–0199 range, which is reserved for
 * fiction, and emails use example.com.
 *
 * Pure data, no I/O. The reset script (scripts/demoSeed.ts) is what writes it,
 * and it sets stock through apply_count like every other stock change. The
 * `targetStock` here is never written to products.current_stock directly.
 *
 * KEYS ARE PERMANENT. Each row's id is derived from its key (see stableId.ts),
 * and the reset recognises demo rows by id. Rename a product's `name` freely;
 * changing its `key` makes the old row look visitor-made to the next reset.
 */
import { stableId } from './stableId.ts'

export type DemoStockUnit = 'each' | 'bottle' | 'can' | 'bag' | 'box' | 'case' | 'tub' | 'loaf'
export type DemoOrderMethod = 'phone' | 'email' | 'rep'

export interface DemoCategory {
  key: string
  id: string
  name: string
  parentId: string | null
  sortOrder: number
}

export interface DemoSupplier {
  key: string
  id: string
  name: string
  contact: string
  orderMethod: DemoOrderMethod
  orderNote: string | null
}

export interface DemoProduct {
  key: string
  id: string
  name: string
  categoryId: string
  supplierId: string
  stockUnit: DemoStockUnit
  packSize: number | null
  bottleSizeMl: number | null
  pourSizeOz: number | null
  parMin: number
  parMax: number
  /** Where the reset brings stock back to, through apply_count. */
  targetStock: number
}

export interface DemoOrderLine {
  key: string
  id: string
  productId: string
  suggestedQty: number
  orderedQty: number
  /** null until the delivery is received. */
  receivedQty: number | null
}

export interface DemoOrder {
  key: string
  id: string
  supplierId: string
  status: 'placed' | 'received'
  /** When the order was placed, in days before the reset runs. */
  placedDaysAgo: number
  /** When the delivery arrived, in days before the reset runs. null while open. */
  receivedDaysAgo: number | null
  lines: DemoOrderLine[]
}

export interface DemoData {
  categories: DemoCategory[]
  suppliers: DemoSupplier[]
  products: DemoProduct[]
  orders: DemoOrder[]
}

// ---------------------------------------------------------------------------
// Categories: three areas, each with a few sub-groups.
// ---------------------------------------------------------------------------

const CATEGORY_TREE: Array<{ key: string; name: string; children: Array<[string, string]> }> = [
  {
    key: 'drinks',
    name: 'Drinks',
    children: [
      ['spirits', 'Spirits'],
      ['wine', 'Wine'],
      ['beer', 'Beer'],
      ['soft-drinks', 'Soft drinks']
    ]
  },
  {
    key: 'food',
    name: 'Food',
    children: [
      ['fresh', 'Fresh'],
      ['frozen', 'Frozen'],
      ['bakery', 'Bakery']
    ]
  },
  {
    key: 'dry-storage',
    name: 'Dry storage',
    children: [
      ['paper-goods', 'Paper goods'],
      ['cleaning', 'Cleaning'],
      ['bar-supplies', 'Bar supplies']
    ]
  }
]

// ---------------------------------------------------------------------------
// Suppliers: six invented businesses.
// ---------------------------------------------------------------------------

const SUPPLIERS: Array<Omit<DemoSupplier, 'id'>> = [
  {
    key: 'copper-kettle',
    name: 'Copper Kettle Beverage Co.',
    contact: '(555) 010-0142 · orders@copperkettle.example.com',
    orderMethod: 'rep',
    orderNote: 'Rep visits Tuesdays. Order by Monday 5pm for that week.'
  },
  {
    key: 'northgate',
    name: 'Northgate Beer & Soda',
    contact: 'orders@northgate.example.com',
    orderMethod: 'email',
    orderNote: 'Delivers Thursdays.'
  },
  {
    key: 'bramble-lane',
    name: 'Bramble Lane Produce',
    contact: '(555) 010-0177',
    orderMethod: 'phone',
    orderNote: 'Call before 9am for next-day delivery.'
  },
  {
    key: 'hearthstone',
    name: 'Hearthstone Bakery',
    contact: '(555) 010-0123',
    orderMethod: 'phone',
    orderNote: null
  },
  {
    key: 'riverbend',
    name: 'Riverbend Foods',
    contact: '(555) 010-0168 · Dana (rep)',
    orderMethod: 'rep',
    orderNote: 'Every other Wednesday.'
  },
  {
    key: 'tidewater',
    name: 'Tidewater Paper & Supply',
    contact: 'sales@tidewater.example.com',
    orderMethod: 'email',
    orderNote: null
  }
]

// ---------------------------------------------------------------------------
// Products.
//
// [key, name, sub-category, supplier, unit, pack, bottle ml, pour oz, par min,
//  par max, target stock]
//
// The targets are chosen so the dashboard has something to say: most items are
// in stock, a handful are low (at or below par min) and a few are out.
// ---------------------------------------------------------------------------

type ProductRow = [
  key: string,
  name: string,
  category: string,
  supplier: string,
  unit: DemoStockUnit,
  pack: number | null,
  bottleMl: number | null,
  pourOz: number | null,
  parMin: number,
  parMax: number,
  target: number
]

// One row per product reads as a stock list; Prettier would break the long
// rows into a dozen lines each.
// prettier-ignore
const PRODUCTS: ProductRow[] = [
  // Spirits
  ['house-vodka', 'House vodka', 'spirits', 'copper-kettle', 'bottle', null, 750, 1.5, 4, 12, 9],
  ['london-dry-gin', 'London dry gin', 'spirits', 'copper-kettle', 'bottle', null, 750, 1.5, 3, 8, 2],
  ['silver-rum', 'Silver rum', 'spirits', 'copper-kettle', 'bottle', null, 750, 1.5, 2, 6, 5],
  ['reposado-tequila', 'Reposado tequila', 'spirits', 'copper-kettle', 'bottle', null, 750, 1.5, 2, 6, 0],
  ['bourbon', 'Bourbon whiskey', 'spirits', 'copper-kettle', 'bottle', null, 750, 1.5, 3, 8, 6.5],
  ['irish-whiskey', 'Irish whiskey', 'spirits', 'copper-kettle', 'bottle', null, 750, 1.5, 2, 5, 3.25],
  ['triple-sec', 'Triple sec', 'spirits', 'copper-kettle', 'bottle', null, 1000, 0.5, 1, 3, 2],
  ['coffee-liqueur', 'Coffee liqueur', 'spirits', 'copper-kettle', 'bottle', null, 750, 1, 1, 3, 1],

  // Wine
  ['house-red', 'House red wine', 'wine', 'copper-kettle', 'bottle', null, 750, null, 6, 18, 14],
  ['house-white', 'House white wine', 'wine', 'copper-kettle', 'bottle', null, 750, null, 6, 18, 11],
  ['sparkling-wine', 'Sparkling wine', 'wine', 'copper-kettle', 'bottle', null, 750, null, 4, 12, 4],
  ['rose', 'Rosé', 'wine', 'copper-kettle', 'bottle', null, 750, null, 3, 9, 7],

  // Beer
  ['pale-ale', 'Pale ale, cans', 'beer', 'northgate', 'case', 24, null, null, 2, 6, 4],
  ['light-lager', 'Light lager, cans', 'beer', 'northgate', 'case', 24, null, null, 3, 8, 5],
  ['stout', 'Stout, cans', 'beer', 'northgate', 'case', 24, null, null, 1, 3, 1],
  ['hard-seltzer', 'Hard seltzer variety pack', 'beer', 'northgate', 'case', 24, null, null, 2, 5, 3],
  ['na-lager', 'Non-alcoholic lager', 'beer', 'northgate', 'case', 24, null, null, 1, 3, 2],

  // Soft drinks
  ['cola', 'Cola, cans', 'soft-drinks', 'northgate', 'case', 24, null, null, 2, 6, 3],
  ['lemon-lime', 'Lemon-lime soda, cans', 'soft-drinks', 'northgate', 'case', 24, null, null, 2, 5, 0],
  ['ginger-ale', 'Ginger ale, cans', 'soft-drinks', 'northgate', 'case', 24, null, null, 1, 4, 2],
  ['tonic', 'Tonic water', 'soft-drinks', 'northgate', 'case', 24, null, null, 2, 6, 2],
  ['sparkling-water', 'Sparkling water', 'soft-drinks', 'northgate', 'case', 24, null, null, 2, 6, 4],

  // Fresh
  ['lemons', 'Lemons', 'fresh', 'bramble-lane', 'bag', 30, null, null, 2, 5, 3],
  ['limes', 'Limes', 'fresh', 'bramble-lane', 'bag', 30, null, null, 2, 6, 1],
  ['lettuce', 'Lettuce', 'fresh', 'bramble-lane', 'each', null, null, null, 6, 18, 10],
  ['tomatoes', 'Tomatoes', 'fresh', 'bramble-lane', 'box', null, null, null, 1, 3, 2],
  ['red-onions', 'Red onions', 'fresh', 'bramble-lane', 'bag', null, null, null, 1, 3, 2],
  ['cheddar-slices', 'Cheddar slices', 'fresh', 'riverbend', 'box', 120, null, null, 1, 3, 2],

  // Frozen
  ['burger-patties', 'Burger patties', 'frozen', 'riverbend', 'box', 40, null, null, 2, 6, 4],
  ['chicken-tenders', 'Chicken tenders', 'frozen', 'riverbend', 'bag', null, null, null, 2, 6, 3],
  ['french-fries', 'French fries', 'frozen', 'riverbend', 'bag', null, null, null, 4, 12, 6],
  ['onion-rings', 'Onion rings', 'frozen', 'riverbend', 'bag', null, null, null, 1, 4, 0],

  // Bakery
  ['burger-buns', 'Burger buns', 'bakery', 'hearthstone', 'bag', 12, null, null, 4, 10, 6],
  ['hot-dog-buns', 'Hot dog buns', 'bakery', 'hearthstone', 'bag', 12, null, null, 2, 6, 3],
  ['sourdough', 'Sourdough', 'bakery', 'hearthstone', 'loaf', null, null, null, 2, 6, 4],

  // Paper goods
  ['cocktail-napkins', 'Cocktail napkins', 'paper-goods', 'tidewater', 'box', null, null, null, 2, 6, 5],
  ['to-go-containers', 'To-go containers', 'paper-goods', 'tidewater', 'case', 200, null, null, 1, 3, 2],
  ['paper-straws', 'Paper straws', 'paper-goods', 'tidewater', 'box', null, null, null, 1, 4, 3],

  // Cleaning
  ['glass-detergent', 'Glass washer detergent', 'cleaning', 'tidewater', 'tub', null, null, null, 1, 3, 2],
  ['sanitiser-tablets', 'Sanitiser tablets', 'cleaning', 'tidewater', 'tub', null, null, null, 1, 3, 1],

  // Bar supplies
  ['cocktail-cherries', 'Cocktail cherries', 'bar-supplies', 'tidewater', 'tub', null, null, null, 1, 3, 2],
  ['simple-syrup', 'Simple syrup', 'bar-supplies', 'tidewater', 'bottle', null, 1000, null, 2, 6, 4]
]

// ---------------------------------------------------------------------------
// Orders: three past deliveries (one of them short) and one still open, so a
// guest can try receiving it.
//
// Lines are [product key, suggested, ordered, received].
// ---------------------------------------------------------------------------

type LineRow = [product: string, suggested: number, ordered: number, received: number | null]

const ORDERS: Array<{
  key: string
  supplier: string
  status: DemoOrder['status']
  placedDaysAgo: number
  receivedDaysAgo: number | null
  lines: LineRow[]
}> = [
  {
    key: 'riverbend-3-weeks',
    supplier: 'riverbend',
    status: 'received',
    placedDaysAgo: 23,
    receivedDaysAgo: 21,
    lines: [
      ['burger-patties', 4, 4, 4],
      ['french-fries', 8, 8, 8],
      // The short shipment: three ordered, two arrived.
      ['onion-rings', 3, 3, 2]
    ]
  },
  {
    key: 'northgate-2-weeks',
    supplier: 'northgate',
    status: 'received',
    placedDaysAgo: 16,
    receivedDaysAgo: 14,
    lines: [
      ['pale-ale', 3, 3, 3],
      ['light-lager', 4, 5, 5],
      ['cola', 3, 3, 3],
      ['lemon-lime', 3, 3, 3]
    ]
  },
  {
    key: 'hearthstone-1-week',
    supplier: 'hearthstone',
    status: 'received',
    placedDaysAgo: 8,
    receivedDaysAgo: 7,
    lines: [
      ['burger-buns', 6, 6, 6],
      ['hot-dog-buns', 3, 3, 3],
      ['sourdough', 4, 4, 4]
    ]
  },
  {
    // Open: suggested quantities are par max minus target stock, as the app
    // would suggest them today.
    key: 'copper-kettle-open',
    supplier: 'copper-kettle',
    status: 'placed',
    placedDaysAgo: 2,
    receivedDaysAgo: null,
    lines: [
      ['london-dry-gin', 6, 6, null],
      ['reposado-tequila', 6, 6, null],
      ['coffee-liqueur', 2, 2, null],
      ['sparkling-wine', 8, 8, null]
    ]
  }
]

// ---------------------------------------------------------------------------

function lookup(ids: Map<string, string>, kind: string, key: string): string {
  const id = ids.get(key)
  if (!id) throw new Error(`Demo data: unknown ${kind} "${key}".`)
  return id
}

function buildDemoData(): DemoData {
  const categories: DemoCategory[] = []
  const categoryIds = new Map<string, string>()

  for (const [topIndex, top] of CATEGORY_TREE.entries()) {
    const topId = stableId(`category:${top.key}`)
    categoryIds.set(top.key, topId)
    categories.push({
      key: top.key,
      id: topId,
      name: top.name,
      parentId: null,
      sortOrder: topIndex
    })

    for (const [childIndex, [key, name]] of top.children.entries()) {
      const id = stableId(`category:${key}`)
      categoryIds.set(key, id)
      categories.push({ key, id, name, parentId: topId, sortOrder: childIndex })
    }
  }

  const suppliers: DemoSupplier[] = SUPPLIERS.map((s) => ({
    ...s,
    id: stableId(`supplier:${s.key}`)
  }))
  const supplierIds = new Map(suppliers.map((s) => [s.key, s.id]))

  const products: DemoProduct[] = PRODUCTS.map(
    ([key, name, category, supplier, unit, pack, bottleMl, pourOz, parMin, parMax, target]) => ({
      key,
      id: stableId(`product:${key}`),
      name,
      categoryId: lookup(categoryIds, 'category', category),
      supplierId: lookup(supplierIds, 'supplier', supplier),
      stockUnit: unit,
      packSize: pack,
      bottleSizeMl: bottleMl,
      pourSizeOz: pourOz,
      parMin,
      parMax,
      targetStock: target
    })
  )
  const productIds = new Map(products.map((p) => [p.key, p.id]))

  const orders: DemoOrder[] = ORDERS.map((o) => ({
    key: o.key,
    id: stableId(`order:${o.key}`),
    supplierId: lookup(supplierIds, 'supplier', o.supplier),
    status: o.status,
    placedDaysAgo: o.placedDaysAgo,
    receivedDaysAgo: o.receivedDaysAgo,
    lines: o.lines.map(([product, suggested, ordered, received]) => ({
      key: `${o.key}/${product}`,
      id: stableId(`order-line:${o.key}/${product}`),
      productId: lookup(productIds, 'product', product),
      suggestedQty: suggested,
      orderedQty: ordered,
      receivedQty: received
    }))
  }))

  return { categories, suppliers, products, orders }
}

export const DEMO_DATA: DemoData = buildDemoData()
