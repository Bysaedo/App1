<script setup lang="ts">
import type { DataTableColumn } from '~/components/ui/DataTable.vue'
import type { SelectOption } from '~/components/ui/Select.vue'
import { APP_ICON_NAMES } from '~/components/AppIcon.vue'

/**
 * Component showcase — development only.
 *
 * Every component in every state, on one page, with no data layer behind it.
 * It is the fastest way to see whether the system still hangs together after a
 * token change, and it is where a new component gets reviewed before a feature
 * screen depends on it.
 *
 * Uses the `showcase` layout so the real shell renders from fabricated values,
 * with no session or organization required.
 */
if (!import.meta.dev) {
  throw createError({ statusCode: 404, statusMessage: 'Not Found' })
}

definePageMeta({ layout: 'showcase' })
useHead({ title: 'Component showcase · KitchenOps' })

// ---------------------------------------------------------------- palette ---
const RAMPS = [
  {
    name: 'Harbor Blue — primary, and the "on order" status',
    steps: [
      { step: '50', cls: 'bg-harbor-50', note: 'tint' },
      { step: '100', cls: 'bg-harbor-100' },
      { step: '200', cls: 'bg-harbor-200' },
      { step: '300', cls: 'bg-harbor-300' },
      { step: '400', cls: 'bg-harbor-400' },
      { step: '500', cls: 'bg-harbor-500', note: 'base' },
      { step: '600', cls: 'bg-harbor-600', note: 'dark' },
      { step: '700', cls: 'bg-harbor-700' },
      { step: '800', cls: 'bg-harbor-800' },
      { step: '900', cls: 'bg-harbor-900' },
      { step: '950', cls: 'bg-harbor-950' }
    ]
  },
  {
    name: 'Teal — secondary',
    steps: [
      { step: '50', cls: 'bg-teal-50', note: 'tint' },
      { step: '100', cls: 'bg-teal-100' },
      { step: '200', cls: 'bg-teal-200' },
      { step: '300', cls: 'bg-teal-300' },
      { step: '400', cls: 'bg-teal-400' },
      { step: '500', cls: 'bg-teal-500', note: 'base' },
      { step: '600', cls: 'bg-teal-600', note: 'buttons' },
      { step: '700', cls: 'bg-teal-700' },
      { step: '800', cls: 'bg-teal-800' },
      { step: '900', cls: 'bg-teal-900' },
      { step: '950', cls: 'bg-teal-950' }
    ]
  },
  {
    name: 'Success — in stock',
    steps: [
      { step: '50', cls: 'bg-success-50', note: 'tint' },
      { step: '100', cls: 'bg-success-100' },
      { step: '200', cls: 'bg-success-200' },
      { step: '300', cls: 'bg-success-300' },
      { step: '400', cls: 'bg-success-400' },
      { step: '500', cls: 'bg-success-500', note: 'base' },
      { step: '600', cls: 'bg-success-600' },
      { step: '700', cls: 'bg-success-700', note: 'badge text' },
      { step: '800', cls: 'bg-success-800' },
      { step: '900', cls: 'bg-success-900' },
      { step: '950', cls: 'bg-success-950' }
    ]
  },
  {
    name: 'Warning — low stock',
    steps: [
      { step: '50', cls: 'bg-warning-50', note: 'tint' },
      { step: '100', cls: 'bg-warning-100' },
      { step: '200', cls: 'bg-warning-200' },
      { step: '300', cls: 'bg-warning-300' },
      { step: '400', cls: 'bg-warning-400' },
      { step: '500', cls: 'bg-warning-500', note: 'base' },
      { step: '600', cls: 'bg-warning-600' },
      { step: '700', cls: 'bg-warning-700', note: 'badge text' },
      { step: '800', cls: 'bg-warning-800' },
      { step: '900', cls: 'bg-warning-900' },
      { step: '950', cls: 'bg-warning-950' }
    ]
  },
  {
    name: 'Danger — out of stock, destructive',
    steps: [
      { step: '50', cls: 'bg-danger-50', note: 'tint' },
      { step: '100', cls: 'bg-danger-100' },
      { step: '200', cls: 'bg-danger-200' },
      { step: '300', cls: 'bg-danger-300' },
      { step: '400', cls: 'bg-danger-400' },
      { step: '500', cls: 'bg-danger-500', note: 'base' },
      { step: '600', cls: 'bg-danger-600' },
      { step: '700', cls: 'bg-danger-700', note: 'badge text' },
      { step: '800', cls: 'bg-danger-800' },
      { step: '900', cls: 'bg-danger-900' },
      { step: '950', cls: 'bg-danger-950' }
    ]
  },
  {
    name: 'Slate — neutrals',
    steps: [
      { step: '50', cls: 'bg-slate-50', note: 'surface' },
      { step: '100', cls: 'bg-slate-100', note: 'page' },
      { step: '200', cls: 'bg-slate-200', note: 'hairline' },
      { step: '300', cls: 'bg-slate-300', note: 'border' },
      { step: '400', cls: 'bg-slate-400', note: 'disabled' },
      { step: '500', cls: 'bg-slate-500', note: 'muted' },
      { step: '600', cls: 'bg-slate-600', note: 'body' },
      { step: '700', cls: 'bg-slate-700' },
      { step: '800', cls: 'bg-slate-800' },
      { step: '900', cls: 'bg-slate-900', note: 'ink' },
      { step: '950', cls: 'bg-slate-950' }
    ]
  }
]

// ------------------------------------------------------------------ forms ---
const textValue = ref('Bombay Sapphire')
const numberValue = ref<string | number | null>(7.5)
const emptyValue = ref<string | number | null>(null)
const errorValue = ref('12 bottles')
const selectValue = ref<string | number | null>('bottle')
const selectEmpty = ref<string | number | null>(null)

const UNIT_OPTIONS: SelectOption[] = [
  { value: 'each', label: 'Each' },
  { value: 'bottle', label: 'Bottle' },
  { value: 'can', label: 'Can' },
  { value: 'bag', label: 'Bag' },
  { value: 'box', label: 'Box' },
  { value: 'case', label: 'Case' },
  { value: 'tub', label: 'Tub' },
  { value: 'loaf', label: 'Loaf' }
]

// ------------------------------------------------------------------ table ---
interface DemoRow extends Record<string, unknown> {
  id: string
  name: string
  supplier: string
  onHand: number
  par: number
  status: 'in-stock' | 'low' | 'out' | 'on-order'
}

const TABLE_COLUMNS: DataTableColumn[] = [
  { key: 'name', label: 'Product' },
  { key: 'supplier', label: 'Supplier' },
  { key: 'onHand', label: 'On hand', numeric: true },
  { key: 'par', label: 'Par', numeric: true },
  { key: 'status', label: 'Status', align: 'right' }
]

const TABLE_ROWS: DemoRow[] = [
  {
    id: '1',
    name: 'Bombay Sapphire',
    supplier: 'Coastal Beverage',
    onHand: 7.5,
    par: 6,
    status: 'in-stock'
  },
  {
    id: '2',
    name: 'Absolut Vodka',
    supplier: 'Coastal Beverage',
    onHand: 2,
    par: 6,
    status: 'low'
  },
  { id: '3', name: 'Lime juice', supplier: 'Harbor Foods', onHand: 0, par: 4, status: 'out' },
  {
    id: '4',
    name: 'Burger buns',
    supplier: 'Harbor Foods',
    onHand: 12,
    par: 20,
    status: 'on-order'
  }
]

const loadingDemo = ref(false)
function toggleLoading() {
  loadingDemo.value = true
  setTimeout(() => (loadingDemo.value = false), 1800)
}
</script>

<template>
  <div class="max-w-5xl space-y-12 pb-16">
    <header>
      <UiBadge status="neutral" label="Development only" size="sm" />
      <h1 class="mt-2 text-2xl font-semibold text-slate-900">Component showcase</h1>
      <p class="mt-1 text-sm text-slate-500">
        Every component in the system, in every state. This route is not built for production.
      </p>
    </header>

    <!-- ================================================== palette -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Palette</h2>
      <p class="mt-1 text-sm text-slate-500">
        Brand anchors are marked. Every other step is derived in oklab from the nearest anchor.
      </p>

      <div class="mt-4 space-y-5">
        <div v-for="ramp in RAMPS" :key="ramp.name">
          <p class="text-sm font-medium text-slate-600">{{ ramp.name }}</p>
          <div class="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-11">
            <div v-for="s in ramp.steps" :key="s.step">
              <div class="h-10 rounded border border-slate-200" :class="s.cls"></div>
              <p class="mt-1 text-xs text-slate-600">{{ s.step }}</p>
              <p v-if="s.note" class="text-xs text-slate-400">{{ s.note }}</p>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ================================================== typography -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Typography</h2>
      <p class="mt-1 text-sm text-slate-500">Inter throughout. Sentence case everywhere.</p>
      <UiCard class="mt-4">
        <div class="space-y-3">
          <p class="text-2xl font-semibold text-slate-900">Page title — 24px semibold ink</p>
          <p class="text-lg font-semibold text-slate-900">Section heading — 18px semibold</p>
          <p class="text-base font-semibold text-slate-900">Card title — 16px semibold</p>
          <p class="text-sm text-slate-600">Body copy — 14px, slate-600, 9.65:1 on white.</p>
          <p class="text-sm text-slate-500">Muted / helper — 14px, slate-500, 5.22:1 on white.</p>
          <p class="tabular-figures text-3xl font-semibold text-slate-900">1,248.5</p>
          <p class="text-xs text-slate-400">
            Tabular figures on the number above, so columns align digit-to-digit.
          </p>
        </div>
      </UiCard>
    </section>

    <!-- ================================================== buttons -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Buttons</h2>
      <p class="mt-1 text-sm text-slate-500">
        One primary action per screen. Secondary uses teal-600 rather than teal-500 — white on
        teal-500 measures 4.16:1, under the 4.5:1 needed for body text.
      </p>

      <UiCard class="mt-4">
        <div class="space-y-6">
          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Variants</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiButton variant="primary">Save count</UiButton>
              <UiButton variant="secondary">Add supplier</UiButton>
              <UiButton variant="outline">Edit</UiButton>
              <UiButton variant="ghost">Cancel</UiButton>
              <UiButton variant="destructive">Delete</UiButton>
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Sizes</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiButton size="sm">Small</UiButton>
              <UiButton size="md">Medium</UiButton>
              <UiButton size="lg">Large</UiButton>
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">With icons</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiButton icon="plus">Add product</UiButton>
              <UiButton variant="secondary" icon="check">Confirm delivery</UiButton>
              <UiButton variant="outline" icon="pencil">Edit</UiButton>
              <UiButton variant="destructive" icon="trash-2">Remove</UiButton>
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Disabled</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiButton disabled>Primary</UiButton>
              <UiButton variant="secondary" disabled>Secondary</UiButton>
              <UiButton variant="outline" disabled>Outline</UiButton>
              <UiButton variant="ghost" disabled>Ghost</UiButton>
              <UiButton variant="destructive" disabled>Destructive</UiButton>
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Loading</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiButton loading>Saving…</UiButton>
              <UiButton variant="secondary" loading>Saving…</UiButton>
              <UiButton variant="outline" loading>Saving…</UiButton>
              <UiButton variant="destructive" loading>Deleting…</UiButton>
              <UiButton :loading="loadingDemo" @click="toggleLoading">
                {{ loadingDemo ? 'Working…' : 'Click to load' }}
              </UiButton>
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Full width, and as a link</p>
            <div class="max-w-sm space-y-3">
              <UiButton block icon="plus">Add your first product</UiButton>
              <UiButton block variant="outline" to="/inventory">Go to inventory</UiButton>
            </div>
          </div>
        </div>
      </UiCard>
    </section>

    <!-- ================================================== badges -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Status badges</h2>
      <p class="mt-1 text-sm text-slate-500">
        Colour is never the only cue — every badge carries its label. Status colours mean stock
        state and nothing else; <code class="text-xs">neutral</code> exists so non-stock labels
        don't borrow one.
      </p>

      <UiCard class="mt-4">
        <div class="space-y-6">
          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Stock states</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiBadge status="in-stock" />
              <UiBadge status="low" />
              <UiBadge status="out" />
              <UiBadge status="on-order" />
              <UiBadge status="neutral" />
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Small, and with custom wording</p>
            <div class="flex flex-wrap items-center gap-3">
              <UiBadge status="in-stock" size="sm" />
              <UiBadge status="low" size="sm" label="Below par" />
              <UiBadge status="out" size="sm" label="Out of stock" />
              <UiBadge status="on-order" size="sm" label="Ordered Tue" />
              <UiBadge status="neutral" size="sm" label="Suggested" />
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-slate-600">Greyscale check</p>
            <p class="mb-2 text-xs text-slate-500">
              Rendered without colour, the way a monochrome screen or a colour-blind reader
              experiences it. Each badge still reads correctly, which is the point of the rule.
            </p>
            <div class="flex flex-wrap items-center gap-3 grayscale">
              <UiBadge status="in-stock" />
              <UiBadge status="low" />
              <UiBadge status="out" />
              <UiBadge status="on-order" />
            </div>
          </div>
        </div>
      </UiCard>
    </section>

    <!-- ================================================== guest banner -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Guest banner</h2>
      <p class="mt-1 text-sm text-slate-500">
        Shown above every page in Demo Kitchen. Teal, because it says nothing about stock.
      </p>
      <GuestBanner class="mt-4" />
    </section>

    <!-- ================================================== form fields -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Form fields</h2>
      <p class="mt-1 text-sm text-slate-500">
        Label above, helper below, error replacing helper. Control borders are slate-500 to clear
        the 3:1 minimum for identifying a control.
      </p>

      <UiCard class="mt-4">
        <div class="grid gap-5 sm:grid-cols-2">
          <UiInput
            v-model="textValue"
            label="Product name"
            helper="As it appears on the invoice."
          />
          <UiInput
            v-model="numberValue"
            label="On hand"
            type="number"
            suffix="bottles"
            :step="0.5"
            helper="Fractional quantities are fine — half a bottle is a real amount."
          />
          <UiInput v-model="emptyValue" label="Par minimum" type="number" placeholder="e.g. 6" />
          <UiInput
            v-model="errorValue"
            label="Par maximum"
            error="Enter a number, not a unit. Just 12."
          />
          <UiInput
            v-model="textValue"
            label="Required field"
            required
            helper="Marked required for both sighted and screen-reader users."
          />
          <UiInput label="Disabled" model-value="Locked" disabled helper="Not editable here." />
          <UiSelect
            v-model="selectValue"
            label="Stock unit"
            :options="UNIT_OPTIONS"
            helper="How you count this product."
          />
          <UiSelect
            v-model="selectEmpty"
            label="Supplier"
            :options="[
              { value: 'coastal', label: 'Coastal Beverage' },
              { value: 'harbor', label: 'Harbor Foods' }
            ]"
            placeholder="Choose a supplier"
            error="Pick a supplier before saving."
          />
        </div>
      </UiCard>
    </section>

    <!-- ================================================== cards + tiles -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Cards and metric tiles</h2>
      <p class="mt-1 text-sm text-slate-500">
        Small muted label, large number. Status attaches as a badge rather than recolouring the
        figure.
      </p>

      <div class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <UiMetricTile label="Products tracked" :value="128" />
        <UiMetricTile label="Below par" :value="9" status="low" hint="Across 3 suppliers" />
        <UiMetricTile label="Out of stock" :value="2" status="out" hint="Needs ordering today" />
        <UiMetricTile
          label="On order"
          :value="4"
          status="on-order"
          to="/orders"
          hint="View orders"
        />
      </div>

      <div class="mt-4 grid gap-4 lg:grid-cols-2">
        <UiCard title="Plain card" description="Title, description and body copy.">
          <p class="text-sm text-slate-600">
            The default surface. White on the page tint, hairline border, no shadow.
          </p>
        </UiCard>

        <UiCard title="With actions and a footer" description="Header-right slot for one action.">
          <template #actions>
            <UiButton size="sm" variant="outline" icon="pencil">Edit</UiButton>
          </template>
          <p class="text-sm text-slate-600">Body content sits between header and footer.</p>
          <template #footer>
            <p class="text-sm text-slate-500">Last counted 3 days ago.</p>
          </template>
        </UiCard>
      </div>
    </section>

    <!-- ================================================== empty states -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Empty states</h2>
      <p class="mt-1 text-sm text-slate-500">
        An invitation with one clear next step — never a bare "nothing here".
      </p>

      <div class="mt-4 grid gap-4 lg:grid-cols-2">
        <UiEmptyState
          icon="package"
          title="No products yet"
          description="Add the things you stock and KitchenOps will start tracking them."
          action-label="Add your first product"
          action-icon="plus"
        />
        <UiEmptyState
          icon="inbox"
          title="No suppliers match that search"
          description="Try a different name, or clear the search to see everyone you order from."
        >
          <template #action>
            <UiButton variant="outline">Clear search</UiButton>
          </template>
        </UiEmptyState>
      </div>
    </section>

    <!-- ================================================== data table -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Data table</h2>
      <p class="mt-1 text-sm text-slate-500">
        Desktop-first. Numeric columns right-align with tabular figures; below <code>md</code> the
        same markup stacks into cards. Narrow the window to see it fold.
      </p>

      <div class="mt-4">
        <UiDataTable
          :columns="TABLE_COLUMNS"
          :rows="TABLE_ROWS"
          caption="Demo inventory rows for the component showcase"
        >
          <template #cell-status="{ row }">
            <UiBadge :status="(row as DemoRow).status" size="sm" />
          </template>
          <template #cell-onHand="{ row }">
            <span :class="(row as DemoRow).onHand === 0 && 'text-danger-700 font-medium'">
              {{ (row as DemoRow).onHand }}
            </span>
          </template>
        </UiDataTable>
      </div>

      <p class="mt-6 mb-2 text-sm font-medium text-slate-600">Empty table</p>
      <UiDataTable :columns="TABLE_COLUMNS" :rows="[]">
        <template #empty>
          <UiEmptyState
            icon="package"
            title="No products yet"
            description="Products you add will be listed here with their stock levels."
            action-label="Add a product"
            action-icon="plus"
          />
        </template>
      </UiDataTable>

      <p class="mt-6 mb-2 text-sm font-medium text-slate-600">Empty table, default fallback</p>
      <UiDataTable :columns="TABLE_COLUMNS" :rows="[]" />
    </section>

    <!-- ================================================== icons -->
    <section>
      <h2 class="text-lg font-semibold text-slate-900">Icons</h2>
      <p class="mt-1 text-sm text-slate-500">
        Lucide paths inlined locally — no runtime fetch. The name union is typed, so a misspelling
        fails the build.
      </p>

      <UiCard class="mt-4">
        <div class="grid grid-cols-3 gap-4 sm:grid-cols-6 lg:grid-cols-8">
          <div v-for="name in APP_ICON_NAMES" :key="name" class="text-center">
            <div
              class="mx-auto flex size-10 items-center justify-center rounded-md border border-slate-200 text-slate-600"
            >
              <AppIcon :name="name" class="size-5" />
            </div>
            <p class="mt-1 truncate text-xs text-slate-500">{{ name }}</p>
          </div>
        </div>
      </UiCard>
    </section>
  </div>
</template>
