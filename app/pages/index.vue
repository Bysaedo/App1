<script setup lang="ts">
import { buildActivity } from '~/utils/activity'

/**
 * Home — the "how are things right now" glance.
 *
 * The pilot user's complaint about a competitor was a home screen crowded with
 * information that did not lead anywhere, so restraint is the feature here.
 * Everything on this page is one of three things: the two numbers that decide
 * whether today is a quiet day or a do-the-order day, the two tasks she
 * actually does, and a short memory of what has happened. There is no chart, no
 * total inventory value, no product count — none of those change what she does
 * next, and CLAUDE.md's fifth tenet says a thing that does not help her decide
 * or act has not earned its place.
 *
 * There is no subtitle under the heading for the same reason. A line of prose
 * would be the first thing read on a screen whose whole job is to answer a
 * question before anything is read.
 */
useHead({ title: 'Home · KitchenOps' })

const {
  lowStockProducts,
  status: productsStatus,
  error: productsError,
  refresh: refreshProducts
} = useProducts()

const {
  orders,
  openOrders,
  status: ordersStatus,
  error: ordersError,
  refresh: refreshOrders
} = useOrders()

const { recentTransactions, error: activityError } = useInventory()

/**
 * "Low" is at or below the reorder point — the same rule that decides what
 * "Generate order" will contain, so the number and the button agree.
 *
 * Products sitting at zero with no par levels set are NOT counted. They are
 * products nobody has set up for reordering yet rather than a problem that
 * arose today, and the orders screen already surfaces that gap at the point it
 * matters. Counting them here would put a permanent alarming number on the
 * landing screen that no amount of ordering could bring down.
 */
const lowCount = computed(() => lowStockProducts.value.length)

/** Placed and not yet received — what is on its way. */
const openOrderCount = computed(() => openOrders.value.length)

const events = computed(() => buildActivity(recentTransactions.value, orders.value))

const loading = computed(
  () => productsStatus.value === 'pending' || ordersStatus.value === 'pending'
)

/**
 * A failed load must never render as two zeros. "Nothing is low" is the most
 * reassuring thing this screen can say, and saying it because the query failed
 * would be the worst lie it could tell.
 */
const loadError = computed(() => productsError.value ?? ordersError.value)

function retry() {
  void refreshProducts()
  void refreshOrders()
}
</script>

<template>
  <div class="max-w-3xl">
    <h1 class="text-2xl font-semibold text-slate-900">Home</h1>

    <!-- Loading -->
    <div v-if="loading" class="mt-6 grid gap-4 sm:grid-cols-2">
      <div class="h-28 animate-pulse rounded-lg bg-slate-200"></div>
      <div class="h-28 animate-pulse rounded-lg bg-slate-200"></div>
    </div>

    <!-- Failed -->
    <div
      v-else-if="loadError"
      role="alert"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
    >
      <div class="flex items-start gap-3">
        <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p class="text-sm font-medium text-danger-700">Couldn't check your stock</p>
          <p class="mt-1 text-sm text-danger-700">
            This is usually a connection problem. Until it loads, treat the numbers below as unknown
            rather than fine.
          </p>
          <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="retry()">Try again</UiButton>
        </div>
      </div>
    </div>

    <!--
      The two numbers, before anything else on the screen. Together they answer
      "is this a quiet day or a do-the-order day?" — low is the one that needs
      acting on and carries the danger colour when it is above zero; open orders
      is awareness only and stays neutral.
    -->
    <div v-else class="mt-6 grid gap-4 sm:grid-cols-2">
      <UiMetricTile
        label="Items low"
        :value="lowCount"
        :tone="lowCount > 0 ? 'danger' : 'default'"
        :hint="lowCount > 0 ? 'At or below their reorder point' : `Everything's stocked`"
        to="/inventory"
      />
      <UiMetricTile
        label="Open orders"
        :value="openOrderCount"
        :hint="openOrderCount > 0 ? 'Placed and on their way' : 'Nothing on the way'"
        to="/receive"
      />
    </div>

    <!--
      Her two recurring tasks, one tap from landing. Generate order is the
      emphasised one — it is the job the numbers above send her to.

      "Start weekly count" is navigation, not a second counting feature: the
      inline stock editing on the inventory list IS the count. The query
      parameter puts the cursor in the first On hand cell so she can walk the
      shelves typing, rather than landing on the screen and having to find it.
    -->
    <div class="mt-6 flex flex-col gap-3 sm:flex-row">
      <UiButton to="/orders" size="lg" icon="clipboard-list">Generate order</UiButton>
      <UiButton to="/inventory?count=1" size="lg" variant="outline" icon="package">
        Start weekly count
      </UiButton>
    </div>

    <!--
      Rendered on the client only, and not for performance.

      "Today" and "yesterday" are local-calendar answers, and so is the grouping
      of a day's counting into one entry. The server runs in UTC, so between
      early evening and midnight it would disagree with the browser about which
      day anything happened on — hydrating over the top of "today" with
      "yesterday". The numbers and the actions above still render on the server,
      which is what this screen is judged on.
    -->
    <UiCard class="mt-8" title="Recent activity">
      <ClientOnly>
        <template #fallback>
          <div class="animate-pulse space-y-3">
            <div class="h-4 w-3/5 rounded bg-slate-100"></div>
            <div class="h-4 w-2/5 rounded bg-slate-100"></div>
            <div class="h-4 w-1/2 rounded bg-slate-100"></div>
          </div>
        </template>

        <p v-if="activityError" class="text-sm text-slate-500">
          Couldn't load recent activity. Your stock numbers above are unaffected.
        </p>
        <ActivityList v-else-if="events.length" :events="events" />
        <p v-else class="text-sm text-slate-500">
          Nothing yet this month. Deliveries, orders and counts show up here as you go.
        </p>
      </ClientOnly>
    </UiCard>
  </div>
</template>
