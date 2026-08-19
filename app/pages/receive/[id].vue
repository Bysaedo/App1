<script setup lang="ts">
import type { DataTableColumn } from '~/components/ui/DataTable.vue'
import type { PurchaseOrderLine } from '~/composables/useOrders'

/**
 * Receiving one delivery.
 *
 * Built to the principle in the mockups: default to the happy path, make
 * exceptions easy. Every line starts at the quantity ordered, so a delivery
 * that arrived complete is one press of Confirm. Only the lines that differ
 * ask for anything.
 *
 * Confirming goes through confirm_delivery, which writes a received ledger row
 * per line and closes the order in a single transaction. That atomicity is why
 * the failure message below can say plainly that nothing was saved — there is
 * no half-received state to explain.
 *
 * Shortfalls are not a partial delivery. One confirmation closes the order and
 * whatever did not turn up simply falls below par again and comes back on next
 * week's suggestion.
 */
const route = useRoute()
const orderId = computed(() => String(route.params.id))

const { orders, status, error, confirmDelivery, refresh } = useOrders()
const { refresh: refreshProducts } = useProducts()

const order = computed(() => orders.value.find((o) => o.id === orderId.value))

useHead(() => ({
  title: order.value?.supplier?.name
    ? `Receive from ${order.value.supplier.name} · KitchenOps`
    : 'Receive · KitchenOps'
}))

/**
 * Quantities she has changed, keyed by line.
 *
 * Absence means "arrived as ordered", which is what makes the happy path free:
 * there is nothing to fill in, and nothing to seed on load. It also sidesteps
 * the trap that a watcher-seeded draft renders empty during SSR.
 */
const received = ref<Record<string, number>>({})

function orderedQty(line: PurchaseOrderLine): number {
  return Number(line.ordered_qty ?? 0)
}

function receivedQty(line: PurchaseOrderLine): number {
  const typed = received.value[line.id]
  return typed === undefined ? orderedQty(line) : typed
}

function setReceived(line: PurchaseOrderLine, value: number | null) {
  // A blank cell is not zero. Nothing arriving is stated by typing 0, which is
  // an explicit claim about the pallet rather than an empty box on a form.
  if (value === null || !Number.isFinite(value) || value < 0) return
  received.value = { ...received.value, [line.id]: value }
}

function resetLine(line: PurchaseOrderLine) {
  const next = Object.fromEntries(Object.entries(received.value).filter(([id]) => id !== line.id))
  received.value = next
}

function difference(line: PurchaseOrderLine): number {
  return receivedQty(line) - orderedQty(line)
}

const differingLines = computed(() =>
  (order.value?.lines ?? []).filter((line) => difference(line) !== 0)
)

const shortLines = computed(() => (order.value?.lines ?? []).filter((line) => difference(line) < 0))

/** What confirming will actually do, in the units she counts in. */
const unitsAdded = computed(() =>
  (order.value?.lines ?? []).reduce((total, line) => total + receivedQty(line), 0)
)

const productsAffected = computed(
  () => (order.value?.lines ?? []).filter((line) => receivedQty(line) > 0).length
)

const confirming = ref(false)
const confirmError = ref<string | null>(null)
const confirmed = ref<{ units: number; transactions: number } | null>(null)

async function confirm() {
  const current = order.value
  if (!current) return

  confirming.value = true
  confirmError.value = null

  try {
    // Built from the order's own lines, so every line is present exactly once
    // whether or not she touched it. The RPC rejects a partial set rather than
    // assuming an omitted line did not arrive, and rightly so — a dropped line
    // would silently lose stock that is sitting on the shelf.
    const result = await confirmDelivery(
      current.id,
      current.lines.map((line) => ({ line_id: line.id, received_qty: receivedQty(line) }))
    )

    // Stock has moved, so the cached product list is now stale. Refreshing here
    // is what makes the new quantities show the moment she looks at inventory.
    await refreshProducts()

    confirmed.value = {
      units: unitsAdded.value,
      transactions: Number(result.transactions_written ?? 0)
    }
  } catch (cause) {
    confirmError.value = cause instanceof Error ? cause.message : 'Could not confirm the delivery.'
  } finally {
    confirming.value = false
  }
}

const COLUMNS: DataTableColumn[] = [
  { key: 'product', label: 'Product' },
  { key: 'ordered_qty', label: 'Ordered', numeric: true },
  { key: 'received_qty', label: 'Received', numeric: true },
  { key: 'difference', label: '', align: 'right' }
]

/**
 * Amber marks a shortfall, because less stock than expected is the low-stock
 * signal the palette reserves it for. Extra is not a problem, so it gets no
 * status colour — just the number, stated plainly.
 */
function differenceLabel(line: PurchaseOrderLine): string {
  const diff = difference(line)
  if (diff === 0) return ''
  if (receivedQty(line) === 0) return 'none arrived'
  return diff < 0 ? `${Math.abs(diff)} short` : `${diff} extra`
}

function rowClass(line: PurchaseOrderLine): string | undefined {
  return difference(line) < 0 ? 'bg-warning-50/60' : undefined
}
</script>

<template>
  <div class="max-w-4xl">
    <NuxtLink
      to="/receive"
      class="text-sm font-medium text-harbor-600 hover:underline focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
    >
      ← Back to deliveries
    </NuxtLink>

    <div v-if="status === 'pending'" class="mt-6 space-y-3">
      <div class="h-8 w-64 animate-pulse rounded bg-slate-200"></div>
      <div class="h-64 animate-pulse rounded-lg bg-slate-200"></div>
    </div>

    <div
      v-else-if="error"
      role="alert"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
    >
      <p class="text-sm font-medium text-danger-700">Couldn't load this delivery</p>
      <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="refresh()">Try again</UiButton>
    </div>

    <UiEmptyState
      v-else-if="!order"
      class="mt-6"
      icon="truck"
      title="Delivery not found"
      description="It may already have been received, or the link may be wrong."
      action-label="Back to deliveries"
      action-to="/receive"
    />

    <!-- Confirmed. Says exactly what landed, because that is the whole reason
         she pressed the button. -->
    <div v-else-if="confirmed" class="mt-6">
      <div class="rounded-lg border border-success-200 bg-success-50 p-6">
        <div class="flex items-start gap-3">
          <AppIcon name="check" class="mt-0.5 size-5 shrink-0 text-success-700" />
          <div>
            <h1 class="text-base font-semibold text-success-700">Delivery received</h1>
            <p class="mt-1 text-sm text-success-700">
              Added {{ confirmed.units }} units to stock from
              {{ order.supplier?.name ?? 'this supplier' }}, across
              {{ confirmed.transactions }}
              {{ confirmed.transactions === 1 ? 'product' : 'products' }}.
            </p>
            <p v-if="shortLines.length" class="mt-2 text-sm text-success-700">
              {{ shortLines.length }}
              {{ shortLines.length === 1 ? 'line was' : 'lines were' }} short. Anything still below
              par will come back on the next order.
            </p>
          </div>
        </div>
        <div class="mt-4 flex flex-wrap gap-3">
          <UiButton to="/receive">Back to deliveries</UiButton>
          <UiButton variant="outline" to="/inventory">View inventory</UiButton>
        </div>
      </div>
    </div>

    <!-- Already closed, e.g. a stale tab or a back-button revisit. -->
    <UiEmptyState
      v-else-if="order.status !== 'placed'"
      class="mt-6"
      icon="check"
      title="Already received"
      description="This delivery has been booked in. Its stock is already counted."
      action-label="Back to deliveries"
      action-to="/receive"
    />

    <template v-else>
      <div class="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold text-slate-900">
            {{ order.supplier?.name ?? 'Supplier' }}
          </h1>
          <p class="mt-1 text-sm text-slate-500">
            Placed {{ new Date(order.created_at).toLocaleDateString() }} · {{ order.lines.length }}
            {{ order.lines.length === 1 ? 'item' : 'items' }}
          </p>
        </div>
        <UiBadge status="on-order" />
      </div>

      <p class="mt-4 text-sm text-slate-600">
        Everything is set to the quantity ordered. Change only the lines that came up short.
      </p>

      <div class="mt-4">
        <UiDataTable
          :columns="COLUMNS"
          :rows="order.lines"
          :row-class="rowClass"
          :caption="`Lines to receive from ${order.supplier?.name ?? 'this supplier'}`"
        >
          <template #cell-product="{ row }">
            <span class="font-medium text-slate-900">
              {{ (row as PurchaseOrderLine).product?.name ?? 'Product' }}
            </span>
            <span class="ml-1 text-slate-500">
              {{ (row as PurchaseOrderLine).product?.stock_unit }}
            </span>
          </template>

          <template #cell-ordered_qty="{ row }">
            <span class="tabular-figures text-slate-600">
              {{ orderedQty(row as PurchaseOrderLine) }}
            </span>
          </template>

          <template #cell-received_qty="{ row }">
            <InlineNumberCell
              :model-value="receivedQty(row as PurchaseOrderLine)"
              column="received_qty"
              :label="`Quantity received of ${(row as PurchaseOrderLine).product?.name ?? 'this product'}`"
              :min="0"
              :step="1"
              @commit="setReceived(row as PurchaseOrderLine, $event)"
            />
          </template>

          <template #cell-difference="{ row }">
            <!-- Doubles as the way back: the chip only exists when a line
                 differs, so it is also the obvious place to undo it. -->
            <button
              v-if="difference(row as PurchaseOrderLine) !== 0"
              type="button"
              class="rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset transition-colors focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
              :class="
                difference(row as PurchaseOrderLine) < 0
                  ? 'bg-warning-50 text-warning-700 ring-warning-600 hover:bg-warning-100'
                  : 'bg-slate-100 text-slate-600 ring-slate-500 hover:bg-slate-200'
              "
              :title="`Reset to the ${orderedQty(row as PurchaseOrderLine)} ordered`"
              @click="resetLine(row as PurchaseOrderLine)"
            >
              {{ differenceLabel(row as PurchaseOrderLine) }}
            </button>
          </template>
        </UiDataTable>
      </div>

      <!-- Atomic failure. Because the whole thing rolls back, this can say so
           without hedging — there is no partly-received order to untangle. -->
      <div
        v-if="confirmError"
        role="alert"
        class="mt-4 rounded-lg border border-danger-200 bg-danger-50 p-4"
      >
        <div class="flex items-start gap-3">
          <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
          <div>
            <p class="text-sm font-medium text-danger-700">Nothing was saved</p>
            <p class="mt-1 text-sm text-danger-700">
              The whole delivery was rolled back, so no stock changed and the order is still open.
              Your quantities are exactly as you left them.
            </p>
            <p class="mt-2 text-sm text-danger-700">{{ confirmError }}</p>
          </div>
        </div>
      </div>

      <!-- What confirming will do, stated before she does it. -->
      <div
        class="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-4 py-4 sm:px-6"
      >
        <div>
          <p class="text-sm text-slate-500">Adds to stock</p>
          <p class="tabular-figures mt-0.5 text-2xl font-semibold text-slate-900">
            +{{ unitsAdded }} units
          </p>
          <p class="mt-0.5 text-sm text-slate-500">
            across {{ productsAffected }}
            {{ productsAffected === 1 ? 'product' : 'products' }}
            <template v-if="differingLines.length">
              ·
              <span class="font-medium text-warning-700">
                {{ differingLines.length }}
                {{ differingLines.length === 1 ? 'line differs' : 'lines differ' }}
              </span>
              from what was ordered
            </template>
          </p>
        </div>

        <UiButton size="lg" :loading="confirming" @click="confirm">
          {{ confirmError ? 'Try again' : 'Confirm delivery' }}
        </UiButton>
      </div>
    </template>
  </div>
</template>
