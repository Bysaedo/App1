<script setup lang="ts">
import type { DataTableColumn } from '~/components/ui/DataTable.vue'
import type { Product } from '~/composables/useProducts'

/**
 * The inventory list — the screen the weekly count happens on.
 *
 * Grouped by sub-group rather than presented as one long table, because that is
 * how the shelves are actually walked: all the beer together, all the snacks
 * together. Filter chips narrow to a top-level area, and search cuts across
 * everything for the quick look-up a phone is used for.
 */
useHead({ title: 'Inventory · KitchenOps' })

const { products, status, error, refresh } = useProducts()

const search = ref('')
/** null = every area. */
const areaFilter = ref<string | null>(null)

const { categories } = useCategories()

/** Area id → name, using the category list so areas with no direct products still resolve. */
const areaNames = computed(() => {
  const map = new Map<string, string>()
  for (const category of categories.value) {
    if (!category.parent_id) map.set(category.id, category.name)
  }
  return map
})

/** The area a product sits in: its category's parent, or the category itself. */
function areaOf(product: Product): string | null {
  const category = product.category
  if (!category) return null
  return category.parent_id ?? category.id
}

const availableAreas = computed(() => {
  const present = new Set<string>()
  for (const product of products.value) {
    const area = areaOf(product)
    if (area) present.add(area)
  }
  return [...present]
    .map((id) => ({ id, name: areaNames.value.get(id) ?? 'Uncategorised' }))
    .sort((a, b) => a.name.localeCompare(b.name))
})

const filtered = computed(() => {
  const term = search.value.trim().toLowerCase()
  return products.value.filter((product) => {
    if (areaFilter.value && areaOf(product) !== areaFilter.value) return false
    if (!term) return true
    return (
      product.name.toLowerCase().includes(term) ||
      (product.category?.name ?? '').toLowerCase().includes(term) ||
      (product.supplier?.name ?? '').toLowerCase().includes(term)
    )
  })
})

/** Products under the sub-group they belong to, in category order. */
const groups = computed(() => {
  const map = new Map<string, { name: string; products: Product[] }>()
  for (const product of filtered.value) {
    const key = product.category?.id ?? 'uncategorised'
    const name = product.category?.name ?? 'Uncategorised'
    const group = map.get(key) ?? { name, products: [] }
    group.products.push(product)
    map.set(key, group)
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
})

const lowCount = computed(() => filtered.value.filter((p) => stockStatus(p) === 'low').length)
const outCount = computed(() => filtered.value.filter((p) => stockStatus(p) === 'out').length)

const COLUMNS: DataTableColumn[] = [
  { key: 'name', label: 'Product' },
  { key: 'unit', label: 'Unit' },
  { key: 'supplier', label: 'Supplier' },
  { key: 'current_stock', label: 'On hand', numeric: true },
  { key: 'par', label: 'Par', numeric: true },
  { key: 'status', label: 'Status', align: 'right' }
]

/**
 * Low and out rows get a tint, but only ever alongside the badge in the same
 * row — colour is a second cue on top of words, never the only one.
 */
function rowClass(product: Product): string | undefined {
  const state = stockStatus(product)
  if (state === 'out') return 'bg-danger-50/60'
  if (state === 'low') return 'bg-warning-50/60'
  return undefined
}

function parRange(product: Product): string {
  if (product.par_min === null && product.par_max === null) return '—'
  return `${product.par_min ?? '—'} – ${product.par_max ?? '—'}`
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold text-slate-900">Inventory</h1>
        <p class="mt-1 text-sm text-slate-500">Everything you stock, and how much is left.</p>
      </div>
      <UiButton to="/inventory/new" icon="plus">Add product</UiButton>
    </div>

    <!-- Loading -->
    <div v-if="status === 'pending'" class="mt-6 animate-pulse space-y-3">
      <div class="h-10 w-full max-w-md rounded bg-slate-200"></div>
      <div class="h-64 rounded-lg bg-slate-200"></div>
    </div>

    <!-- Failed -->
    <div
      v-else-if="error"
      role="alert"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
    >
      <div class="flex items-start gap-3">
        <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p class="text-sm font-medium text-danger-700">Couldn't load your inventory</p>
          <p class="mt-1 text-sm text-danger-700">
            This is usually a connection problem rather than anything wrong with your data.
          </p>
          <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="refresh()">Try again</UiButton>
        </div>
      </div>
    </div>

    <!-- Nothing stocked yet -->
    <UiEmptyState
      v-else-if="!products.length"
      class="mt-6"
      icon="package"
      title="No products yet"
      description="Add the things you stock and KitchenOps will start tracking what's running low."
      action-label="Add your first product"
      action-icon="plus"
      action-to="/inventory/new"
    />

    <template v-else>
      <!-- Filters -->
      <div class="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="rounded-full px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
            :class="
              areaFilter === null
                ? 'bg-harbor-500 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-300 ring-inset hover:bg-slate-100'
            "
            :aria-pressed="areaFilter === null"
            @click="areaFilter = null"
          >
            All
          </button>
          <button
            v-for="area in availableAreas"
            :key="area.id"
            type="button"
            class="rounded-full px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
            :class="
              areaFilter === area.id
                ? 'bg-harbor-500 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-300 ring-inset hover:bg-slate-100'
            "
            :aria-pressed="areaFilter === area.id"
            @click="areaFilter = area.id"
          >
            {{ area.name }}
          </button>
        </div>

        <div class="w-full sm:max-w-xs">
          <label for="inventory-search" class="sr-only">Search products</label>
          <input
            id="inventory-search"
            v-model="search"
            type="search"
            placeholder="Search products, categories, suppliers"
            class="block w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-harbor-500 focus:ring-2 focus:ring-harbor-500/30 focus:outline-none"
          />
        </div>
      </div>

      <!-- A one-line read of what needs attention, before any tables. -->
      <p class="mt-3 text-sm text-slate-500">
        {{ filtered.length }} product{{ filtered.length === 1 ? '' : 's' }}
        <template v-if="outCount || lowCount">
          ·
          <span v-if="outCount" class="font-medium text-danger-700">{{ outCount }} out</span>
          <span v-if="outCount && lowCount">, </span>
          <span v-if="lowCount" class="font-medium text-warning-700">{{ lowCount }} low</span>
        </template>
      </p>

      <!-- Search or filter matched nothing -->
      <UiEmptyState
        v-if="!filtered.length"
        class="mt-6"
        icon="inbox"
        title="Nothing matches that"
        description="Try a different search, or clear the filters to see everything you stock."
      >
        <template #action>
          <UiButton
            variant="outline"
            @click="
              () => {
                search = ''
                areaFilter = null
              }
            "
          >
            Clear filters
          </UiButton>
        </template>
      </UiEmptyState>

      <div v-else class="mt-6 space-y-8">
        <section v-for="group in groups" :key="group.name">
          <h2 class="mb-2 text-sm font-semibold text-slate-900">
            {{ group.name }}
            <span class="ml-1 font-normal text-slate-500">({{ group.products.length }})</span>
          </h2>

          <UiDataTable
            :columns="COLUMNS"
            :rows="group.products"
            :row-class="rowClass"
            :caption="`Products in ${group.name}`"
          >
            <template #cell-name="{ row }">
              <NuxtLink
                :to="`/inventory/${(row as Product).id}`"
                class="font-medium text-harbor-600 hover:underline"
              >
                {{ (row as Product).name }}
              </NuxtLink>
            </template>

            <template #cell-unit="{ row }">{{ describeUnit(row as Product) }}</template>

            <template #cell-supplier="{ row }">
              {{ (row as Product).supplier?.name ?? '—' }}
            </template>

            <template #cell-par="{ row }">{{ parRange(row as Product) }}</template>

            <template #cell-status="{ row }">
              <UiBadge :status="stockStatus(row as Product)" size="sm" />
            </template>
          </UiDataTable>
        </section>
      </div>
    </template>
  </div>
</template>
