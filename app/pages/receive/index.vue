<script setup lang="ts">
import type { PurchaseOrder } from '~/composables/useOrders'

/**
 * Deliveries waiting to be received.
 *
 * A short list by design — these are orders placed and not yet arrived, and a
 * bar has a handful at a time. Each one opens onto its own receiving screen
 * rather than expanding here, because ticking off a delivery is a table of
 * quantities and deserves the width.
 */
useHead({ title: 'Receive · KitchenOps' })

const { openOrders, status, error, refresh } = useOrders()

/** Newest first: the delivery that just arrived is usually the one she wants. */
const ordered = computed(() =>
  [...openOrders.value].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )
)

function lineCount(order: PurchaseOrder): number {
  return order.lines.length
}

function unitTotal(order: PurchaseOrder): number {
  return order.lines.reduce((total, line) => total + Number(line.ordered_qty ?? 0), 0)
}

function placedOn(order: PurchaseOrder): string {
  return new Date(order.created_at).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  })
}

/** How long it has been waiting, which is the thing that makes one order stand out. */
function waitingFor(order: PurchaseOrder): string {
  const days = Math.floor((Date.now() - new Date(order.created_at).getTime()) / 86_400_000)
  if (days <= 0) return 'placed today'
  if (days === 1) return 'placed yesterday'
  return `waiting ${days} days`
}
</script>

<template>
  <div class="max-w-4xl">
    <h1 class="text-2xl font-semibold text-slate-900">Receive</h1>
    <p class="mt-1 text-sm text-slate-500">
      Deliveries you are waiting on. Open one when it lands.
    </p>

    <div v-if="status === 'pending'" class="mt-6 space-y-3">
      <div class="h-20 animate-pulse rounded-lg bg-slate-200"></div>
      <div class="h-20 animate-pulse rounded-lg bg-slate-200"></div>
    </div>

    <div
      v-else-if="error"
      role="alert"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
    >
      <div class="flex items-start gap-3">
        <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p class="text-sm font-medium text-danger-700">Couldn't load your orders</p>
          <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="refresh()">Try again</UiButton>
        </div>
      </div>
    </div>

    <UiEmptyState
      v-else-if="!ordered.length"
      class="mt-6"
      icon="truck"
      title="Nothing on its way"
      description="Orders you place will appear here until the delivery arrives."
      action-label="Check what's low"
      action-to="/orders"
    />

    <div v-else class="mt-6 space-y-3">
      <NuxtLink
        v-for="order in ordered"
        :key="order.id"
        :to="`/receive/${order.id}`"
        class="block rounded-lg border border-slate-200 bg-white px-4 py-4 transition-colors hover:border-harbor-300 hover:bg-harbor-50 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:ring-offset-2 focus-visible:outline-none sm:px-6"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="font-medium text-slate-900">{{ order.supplier?.name ?? 'Supplier' }}</p>
            <p class="mt-0.5 text-sm text-slate-500">
              Placed {{ placedOn(order) }} · {{ lineCount(order) }}
              {{ lineCount(order) === 1 ? 'item' : 'items' }} · {{ unitTotal(order) }} units
            </p>
          </div>
          <div class="flex items-center gap-3">
            <span class="text-sm text-slate-500">{{ waitingFor(order) }}</span>
            <UiBadge status="on-order" />
          </div>
        </div>
      </NuxtLink>
    </div>
  </div>
</template>
