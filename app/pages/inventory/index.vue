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

/**
 * Inline editing of the three numbers changed most often.
 *
 * Everything below reads through `edit.merged(product)` rather than the fetched
 * row, so a typed figure drives the badge and the low-stock tint immediately —
 * seeing an amber row turn green is the confirmation that the number landed.
 */
const edit = useInventoryEditor()
// Destructured so the template reads these as plain values; they are refs, so
// reactivity survives the destructuring.
const { unsavedCount, failedCount, isSaving } = edit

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

// Counted from the edited values, so the header line moves with the badges.
const lowCount = computed(
  () => filtered.value.filter((p) => stockStatus(edit.merged(p)) === 'low').length
)
const outCount = computed(
  () => filtered.value.filter((p) => stockStatus(edit.merged(p)) === 'out').length
)

/**
 * Par is two columns rather than one "6 – 12" cell.
 *
 * A single cell reads more tidily, but the minimum and the maximum are edited
 * independently and many products have neither filled in yet. Splitting them
 * gives each its own place to type and its own keyboard column.
 */
const COLUMNS: DataTableColumn[] = [
  { key: 'name', label: 'Product' },
  { key: 'unit', label: 'Unit' },
  { key: 'supplier', label: 'Supplier' },
  { key: 'current_stock', label: 'On hand', numeric: true },
  { key: 'par_min', label: 'Par min', numeric: true },
  { key: 'par_max', label: 'Par max', numeric: true },
  { key: 'status', label: 'Status', align: 'right' }
]

/**
 * Low and out rows get a tint, but only ever alongside the badge in the same
 * row — colour is a second cue on top of words, never the only one.
 */
function rowClass(product: Product): string | undefined {
  const state = stockStatus(edit.merged(product))
  if (state === 'out') return 'bg-danger-50/60'
  if (state === 'low') return 'bg-warning-50/60'
  return undefined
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
        <span class="hidden md:inline">
          · Type in the On hand or Par columns; Tab moves down, Escape undoes.
        </span>
      </p>

      <!--
        Sticky so it stays in view during a shelf walk. Per-row ticks answer
        "did that one save?"; this answers "is anything still outstanding?"
        without scrolling 309 rows to find out.
      -->
      <div
        v-if="unsavedCount > 0 || isSaving"
        class="sticky top-2 z-10 mt-3 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-sm shadow-sm"
        :class="
          failedCount > 0
            ? 'border-danger-200 bg-danger-50 text-danger-700'
            : 'border-slate-200 bg-white text-slate-600'
        "
        role="status"
      >
        <template v-if="failedCount > 0">
          <AppIcon name="circle-alert" class="size-4 shrink-0" />
          <span class="font-medium">
            {{ failedCount }}
            {{ failedCount === 1 ? 'edit' : 'edits' }} didn't save
          </span>
          <span class="text-danger-700">Your numbers are still on screen.</span>
          <UiButton size="sm" variant="outline" icon="refresh-cw" @click="edit.retryFailed()">
            Try again
          </UiButton>
        </template>

        <template v-else-if="isSaving">
          <AppIcon name="loader-circle" class="size-4 shrink-0 animate-spin" />
          <span>Saving…</span>
        </template>

        <template v-else>
          <span class="size-1.5 rounded-full bg-slate-400"></span>
          <span>
            {{ unsavedCount }}
            {{ unsavedCount === 1 ? 'change' : 'changes' }} waiting to save
          </span>
          <UiButton size="sm" variant="ghost" @click="edit.flush()">Save now</UiButton>
        </template>
      </div>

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

            <template #cell-current_stock="{ row }">
              <InlineNumberCell
                :model-value="edit.valueFor(row as Product, 'current_stock')"
                column="current_stock"
                :label="`On hand for ${(row as Product).name}`"
                :min="0"
                :step="0.25"
                @commit="edit.commit(row as Product, 'current_stock', $event)"
                @cancel="edit.cancel(row as Product, 'current_stock')"
              />
            </template>

            <template #cell-par_min="{ row }">
              <InlineNumberCell
                :model-value="edit.valueFor(row as Product, 'par_min')"
                column="par_min"
                :label="`Par minimum for ${(row as Product).name}`"
                placeholder="—"
                :min="0"
                @commit="edit.commit(row as Product, 'par_min', $event)"
                @cancel="edit.cancel(row as Product, 'par_min')"
              />
            </template>

            <template #cell-par_max="{ row }">
              <InlineNumberCell
                :model-value="edit.valueFor(row as Product, 'par_max')"
                column="par_max"
                :label="`Par maximum for ${(row as Product).name}`"
                placeholder="—"
                :min="0"
                @commit="edit.commit(row as Product, 'par_max', $event)"
                @cancel="edit.cancel(row as Product, 'par_max')"
              />
            </template>

            <template #cell-status="{ row }">
              <div class="flex items-center justify-end gap-2">
                <InlineSaveState :state="edit.statusFor((row as Product).id)" />
                <UiBadge :status="stockStatus(edit.merged(row as Product))" size="sm" />
              </div>
            </template>
          </UiDataTable>
        </section>
      </div>
    </template>
  </div>
</template>
