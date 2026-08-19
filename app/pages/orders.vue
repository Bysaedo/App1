<script setup lang="ts">
import type { DataTableColumn } from '~/components/ui/DataTable.vue'
import type { SelectOption } from '~/components/ui/Select.vue'
import type { PurchaseOrder, SuggestedOrderGroup } from '~/composables/useOrders'

/**
 * Suggested orders.
 *
 * Built around CLAUDE.md's second tenet: the app suggests, she decides. Nothing
 * here reaches a supplier — placing an order records it in the app, and she
 * still rings, emails or tells the rep exactly as she does now.
 *
 * Every line shows the arithmetic behind its number ("have 2 · par 5-10"),
 * because a suggestion she cannot check is a suggestion she will re-check by
 * hand, and then the feature has saved her nothing.
 */
useHead({ title: 'Orders · KitchenOps' })

const { openOrders, status: ordersStatus, generateSuggestions, placeSupplierOrder } = useOrders()
const { products, status: productsStatus } = useProducts()

/** One line of the order being built, before anything is written down. */
interface DraftLine {
  product_id: string
  product_name: string
  stock_unit: string
  current_stock: number
  par_min: number | null
  par_max: number | null
  /** What the app worked out. Zero for a product she added herself. */
  suggested_qty: number
  ordered_qty: number
}

interface DraftGroup {
  supplier_id: string | null
  supplier_name: string | null
  lines: DraftLine[]
}

/**
 * null means "not looked yet", which is a different screen from "looked and
 * found nothing". Collapsing the two would tell her everything is fine before
 * anything had been checked.
 */
const draft = ref<DraftGroup[] | null>(null)
const generating = ref(true)
const generateError = ref<string | null>(null)

/** Supplier ids currently being placed, so only that button shows a spinner. */
const placing = ref<string[]>([])
const placeError = ref<string | null>(null)
const placed = ref<Array<{ supplier: string; lines: number }>>([])

const lowItemCount = computed(() =>
  (draft.value ?? []).reduce((total, group) => total + group.lines.length, 0)
)
const supplierCount = computed(() => (draft.value ?? []).length)

/**
 * Products that can never be suggested, because a reorder point needs both a
 * minimum to fall below and a maximum to order up to.
 *
 * Surfaced because it is the one thing that makes this screen more useful, and
 * because a short suggestion list is otherwise indistinguishable from a
 * well-stocked bar.
 */
const productsWithoutPar = computed(
  () => products.value.filter((p) => p.par_min === null || p.par_max === null).length
)

function toDraftGroup(group: SuggestedOrderGroup): DraftGroup {
  return {
    supplier_id: group.supplier_id,
    supplier_name: group.supplier_name,
    lines: group.lines.map((line) => ({
      product_id: line.product_id,
      product_name: line.product_name,
      stock_unit: line.stock_unit,
      current_stock: Number(line.current_stock),
      par_min: line.par_min === null ? null : Number(line.par_min),
      par_max: line.par_max === null ? null : Number(line.par_max),
      suggested_qty: Number(line.suggested_qty),
      // Starts at the suggestion, which is the point of making one. She can
      // change any of them before placing.
      ordered_qty: Number(line.suggested_qty)
    }))
  }
}

async function generate() {
  generating.value = true
  generateError.value = null
  placeError.value = null
  placed.value = []
  try {
    draft.value = (await generateSuggestions()).map(toDraftGroup)
  } catch (cause) {
    generateError.value =
      cause instanceof Error ? cause.message : 'Could not work out what needs ordering.'
  } finally {
    generating.value = false
  }
}

/**
 * Checked on arrival rather than behind a button.
 *
 * Working out what is low is the only thing this screen does, so asking her to
 * press something first adds a step to the task she came to do. The button
 * stays as "check again", for after she has counted a shelf or two.
 *
 * Client-side rather than during SSR: the suggestion needs a resolved
 * organization, and racing the two on the server would sometimes ask the
 * database for the orders of nobody in particular.
 */
onMounted(() => {
  void generate()
})

// --- editing the draft ------------------------------------------------------

function lineIn(supplierId: string | null, productId: string): DraftLine | undefined {
  return draft.value
    ?.find((g) => g.supplier_id === supplierId)
    ?.lines.find((l) => l.product_id === productId)
}

function setQuantity(supplierId: string | null, productId: string, value: number | null) {
  const line = lineIn(supplierId, productId)
  if (!line || value === null || !Number.isFinite(value) || value < 0) return
  line.ordered_qty = value
}

function resetQuantity(supplierId: string | null, productId: string) {
  const line = lineIn(supplierId, productId)
  if (line) line.ordered_qty = line.suggested_qty
}

/** Drops a line she does not want. An emptied group goes with it. */
function removeLine(supplierId: string | null, productId: string) {
  if (!draft.value) return
  const group = draft.value.find((g) => g.supplier_id === supplierId)
  if (!group) return
  group.lines = group.lines.filter((l) => l.product_id !== productId)
  draft.value = draft.value.filter((g) => g.lines.length > 0)
}

const addSelection = ref<string | number | null>(null)

/** Products not already in the draft — she may know something is low before par does. */
const addableProducts = computed<SelectOption[]>(() => {
  const already = new Set((draft.value ?? []).flatMap((g) => g.lines.map((l) => l.product_id)))
  return products.value
    .filter((p) => !already.has(p.id))
    .map((p) => ({
      value: p.id,
      label: p.supplier?.name ? `${p.name} — ${p.supplier.name}` : `${p.name} — no supplier`
    }))
})

/**
 * Adds a product to its own supplier's group, creating that group if this is
 * the first thing being ordered from them.
 *
 * suggested_qty is zero: the app did not suggest this, she did, and recording
 * that honestly is what keeps the two numbers meaningful side by side. The
 * quantity starts at one rather than a computed shortfall, because inventing a
 * suggestion for a product that is not below par would be making one up.
 */
function addProduct(productId: string) {
  if (!draft.value || !productId) return
  const product = products.value.find((p) => p.id === productId)
  if (!product) return

  const supplierId = product.supplier?.id ?? null
  let group = draft.value.find((g) => g.supplier_id === supplierId)
  if (!group) {
    group = {
      supplier_id: supplierId,
      supplier_name: product.supplier?.name ?? null,
      lines: []
    }
    draft.value.push(group)
  }

  group.lines.push({
    product_id: product.id,
    product_name: product.name,
    stock_unit: product.stock_unit,
    current_stock: Number(product.current_stock),
    par_min: product.par_min === null ? null : Number(product.par_min),
    par_max: product.par_max === null ? null : Number(product.par_max),
    suggested_qty: 0,
    ordered_qty: 1
  })

  addSelection.value = null
}

// --- placing ----------------------------------------------------------------

async function place(group: DraftGroup) {
  if (!group.supplier_id) return
  const supplierId = group.supplier_id
  placing.value = [...placing.value, supplierId]
  placeError.value = null

  try {
    await placeSupplierOrder(
      supplierId,
      group.lines.map((line) => ({
        product_id: line.product_id,
        suggested_qty: line.suggested_qty,
        ordered_qty: line.ordered_qty
      }))
    )

    placed.value = [
      ...placed.value,
      { supplier: group.supplier_name ?? 'Supplier', lines: group.lines.length }
    ]
    // Gone from the draft, but it reappears below under what is on its way, so
    // the order does not simply vanish off the screen.
    draft.value = (draft.value ?? []).filter((g) => g.supplier_id !== supplierId)
  } catch (cause) {
    placeError.value = cause instanceof Error ? cause.message : 'Could not place the order.'
  } finally {
    placing.value = placing.value.filter((id) => id !== supplierId)
  }
}

// --- display ----------------------------------------------------------------

const LINE_COLUMNS: DataTableColumn[] = [
  { key: 'product_name', label: 'Product' },
  { key: 'why', label: 'Why' },
  { key: 'ordered_qty', label: 'Order', numeric: true },
  { key: 'remove', label: '', align: 'right' }
]

/** The arithmetic, in words: "have 2 bottle · par 5-10". */
function reasoning(line: DraftLine): string {
  const have = `have ${line.current_stock} ${line.stock_unit}`
  if (line.par_min === null || line.par_max === null) return `${have} · no par set`
  return `${have} · par ${line.par_min}–${line.par_max}`
}

function orderTotal(order: PurchaseOrder): number {
  return order.lines.reduce((total, line) => total + Number(line.ordered_qty ?? 0), 0)
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

const loading = computed(
  () => productsStatus.value === 'pending' || ordersStatus.value === 'pending'
)

/**
 * Products that are already on an order she has placed but not yet received.
 *
 * Worth flagging because the suggestion cannot know about them: stock does not
 * move until a delivery is received, so a product ordered this morning is still
 * below par this afternoon and will be suggested again. Marking it is enough —
 * dropping it automatically would be the app deciding, and she may well want a
 * second case before the first arrives.
 */
const alreadyOnOrder = computed(() => {
  const ids = new Map<string, number>()
  for (const order of openOrders.value) {
    for (const line of order.lines) {
      ids.set(line.product_id, (ids.get(line.product_id) ?? 0) + Number(line.ordered_qty ?? 0))
    }
  }
  return ids
})
</script>

<template>
  <div class="max-w-5xl">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold text-slate-900">Orders</h1>
        <p class="mt-1 text-sm text-slate-500">
          What needs ordering, and what is already on its way.
        </p>
      </div>
      <UiButton :loading="generating" icon="refresh-cw" @click="generate">Check again</UiButton>
    </div>

    <!-- Placing an order contacts nobody. Said once, plainly, where it matters
         rather than buried in a tooltip. -->
    <p class="mt-3 flex items-start gap-2 text-sm text-slate-500">
      <AppIcon name="circle-alert" class="mt-0.5 size-4 shrink-0 text-slate-400" />
      <span>
        Placing an order records it here only — nothing is sent to the supplier. Call, email or tell
        the rep as usual.
      </span>
    </p>

    <div
      v-if="generateError"
      role="alert"
      class="mt-4 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
    >
      <p>{{ generateError }}</p>
      <UiButton class="mt-2" size="sm" variant="outline" icon="refresh-cw" @click="generate">
        Try again
      </UiButton>
    </div>

    <div
      v-for="entry in placed"
      :key="entry.supplier"
      role="status"
      class="mt-4 flex items-center gap-2 rounded-md border border-success-200 bg-success-50 px-3 py-2 text-sm text-success-700"
    >
      <AppIcon name="check" class="size-4 shrink-0" />
      <span>
        Order for {{ entry.supplier }} recorded — {{ entry.lines }}
        {{ entry.lines === 1 ? 'line' : 'lines' }}. Send it to them however you normally do.
      </span>
    </div>

    <div
      v-if="placeError"
      role="alert"
      class="mt-4 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
    >
      {{ placeError }}
    </div>

    <div v-if="generating" class="mt-6 animate-pulse space-y-3">
      <div class="h-6 w-56 rounded bg-slate-200"></div>
      <div class="h-48 rounded-lg bg-slate-200"></div>
    </div>

    <!-- Looked, and nothing is below par. -->
    <UiEmptyState
      v-else-if="draft && draft.length === 0"
      class="mt-6"
      icon="check"
      title="Nothing is below par"
      :description="
        productsWithoutPar > 0
          ? `Everything with a reorder point is stocked above it. ${productsWithoutPar} products have no par levels set, so they cannot be checked.`
          : 'Everything with a reorder point is stocked above it.'
      "
    >
      <template v-if="productsWithoutPar > 0" #action>
        <UiButton variant="outline" to="/inventory">Set par levels</UiButton>
      </template>
    </UiEmptyState>

    <template v-else-if="draft">
      <div class="mt-6 flex flex-wrap items-baseline justify-between gap-3">
        <p class="text-sm text-slate-600">
          <span class="font-medium text-slate-900">{{ lowItemCount }}</span>
          {{ lowItemCount === 1 ? 'item' : 'items' }} to order from
          <span class="font-medium text-slate-900">{{ supplierCount }}</span>
          {{ supplierCount === 1 ? 'supplier' : 'suppliers' }}
        </p>
        <p v-if="productsWithoutPar > 0" class="text-sm text-slate-500">
          {{ productsWithoutPar }} products have no par levels —
          <NuxtLink to="/inventory" class="font-medium text-harbor-600 hover:underline">
            set them
          </NuxtLink>
          to include those here.
        </p>
      </div>

      <div class="mt-4 space-y-6">
        <UiCard
          v-for="group in draft"
          :key="group.supplier_id ?? 'unassigned'"
          :title="group.supplier_name ?? 'No supplier assigned'"
          :description="`${group.lines.length} ${group.lines.length === 1 ? 'item' : 'items'}`"
          flush
        >
          <template #actions>
            <UiButton
              v-if="group.supplier_id"
              :loading="placing.includes(group.supplier_id)"
              @click="place(group)"
            >
              Place order
            </UiButton>
          </template>

          <!--
            Suppliers are names she types in, so a group with none is hers to
            fix. The link goes to the suppliers screen with its assignment panel
            already open, rather than to the inventory list where it would mean
            editing each product in turn.
          -->
          <p
            v-if="!group.supplier_id"
            class="border-b border-slate-200 bg-warning-50 px-4 py-3 text-sm text-warning-700 sm:px-6"
          >
            These products have no supplier yet, so there is nobody to order them from.
            <NuxtLink to="/suppliers?unassigned=1" class="font-medium underline">
              Assign one
            </NuxtLink>
            and check again.
          </p>

          <div class="px-4 py-4 sm:px-6">
            <UiDataTable
              :columns="LINE_COLUMNS"
              :rows="group.lines"
              row-key="product_id"
              :caption="`Products to order from ${group.supplier_name ?? 'an unassigned supplier'}`"
            >
              <template #cell-product_name="{ row }">
                <NuxtLink
                  :to="`/inventory/${(row as DraftLine).product_id}`"
                  class="font-medium text-harbor-600 hover:underline"
                >
                  {{ (row as DraftLine).product_name }}
                </NuxtLink>
              </template>

              <template #cell-why="{ row }">
                <span class="text-slate-500">{{ reasoning(row as DraftLine) }}</span>
                <span
                  v-if="alreadyOnOrder.has((row as DraftLine).product_id)"
                  class="ml-2 inline-flex items-center rounded-full bg-harbor-50 px-2 py-0.5 text-xs font-medium text-harbor-700 ring-1 ring-harbor-200 ring-inset"
                  :title="'Already on an order you have placed but not received'"
                >
                  {{ alreadyOnOrder.get((row as DraftLine).product_id) }} on order
                </span>
              </template>

              <template #cell-ordered_qty="{ row }">
                <div class="flex items-center justify-end gap-2">
                  <!-- Only once she has moved off the suggestion, so the
                       difference is visible and reversible in one click. -->
                  <button
                    v-if="(row as DraftLine).ordered_qty !== (row as DraftLine).suggested_qty"
                    type="button"
                    class="text-xs text-slate-500 underline hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
                    :title="`Reset to the suggested ${(row as DraftLine).suggested_qty}`"
                    @click="resetQuantity(group.supplier_id, (row as DraftLine).product_id)"
                  >
                    was {{ (row as DraftLine).suggested_qty }}
                  </button>
                  <InlineNumberCell
                    :model-value="(row as DraftLine).ordered_qty"
                    column="ordered_qty"
                    :label="`Quantity to order of ${(row as DraftLine).product_name}`"
                    :min="0"
                    :step="1"
                    @commit="setQuantity(group.supplier_id, (row as DraftLine).product_id, $event)"
                  />
                </div>
              </template>

              <template #cell-remove="{ row }">
                <button
                  type="button"
                  class="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-danger-600 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
                  :aria-label="`Remove ${(row as DraftLine).product_name} from this order`"
                  @click="removeLine(group.supplier_id, (row as DraftLine).product_id)"
                >
                  <AppIcon name="x" class="size-4" />
                </button>
              </template>
            </UiDataTable>
          </div>
        </UiCard>
      </div>

      <!-- Adding sits below the groups rather than inside one, because the
           product decides which supplier it belongs to. -->
      <UiCard class="mt-6" title="Add something else">
        <div class="flex flex-wrap items-end gap-3">
          <div class="min-w-64 flex-1">
            <UiSelect
              v-model="addSelection"
              label="Product"
              :options="addableProducts"
              placeholder="Choose a product to add"
              helper="It joins the order for whichever supplier it belongs to."
            />
          </div>
          <UiButton
            variant="secondary"
            icon="plus"
            :disabled="!addSelection"
            @click="addProduct(String(addSelection))"
          >
            Add to order
          </UiButton>
        </div>
      </UiCard>
    </template>

    <section class="mt-10">
      <h2 class="text-lg font-semibold text-slate-900">On its way</h2>
      <p class="mt-1 text-sm text-slate-500">Orders you have placed and are waiting on.</p>

      <div v-if="loading" class="mt-4 h-24 animate-pulse rounded-lg bg-slate-200"></div>

      <UiEmptyState
        v-else-if="!openOrders.length"
        class="mt-4"
        icon="truck"
        title="No orders waiting"
        description="Orders you place will be listed here until the delivery arrives."
      />

      <div v-else class="mt-4 space-y-3">
        <UiCard v-for="order in openOrders" :key="order.id">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p class="font-medium text-slate-900">{{ order.supplier?.name ?? 'Supplier' }}</p>
              <p class="mt-0.5 text-sm text-slate-500">
                Placed {{ formatDate(order.created_at) }} · {{ order.lines.length }}
                {{ order.lines.length === 1 ? 'line' : 'lines' }} · {{ orderTotal(order) }} units
              </p>
            </div>
            <UiBadge status="on-order" />
          </div>
        </UiCard>
      </div>
    </section>
  </div>
</template>
