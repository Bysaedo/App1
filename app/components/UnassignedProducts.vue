<script setup lang="ts">
import type { SelectOption } from './ui/Select.vue'

/**
 * The products nobody has said who to buy from, and the means to fix that.
 *
 * This is the gap that quietly breaks the ordering loop. generate_suggested_order
 * groups by supplier, so a product with none has no group to sit in and can
 * never appear in an order however low it runs. The orders screen shows those
 * products stranded in a group it cannot place and sends her here.
 *
 * Selection and one bulk assign, rather than a dropdown on every row. On the
 * pilot's real data 271 of 309 products are unassigned, and most of a shelf
 * comes from the same place — picking eleven beers and saying "Greco" once is
 * the difference between this screen fixing the gap and merely displaying it.
 * A single row is just a selection of one, so there is one mechanism, not two.
 */
export interface AssignableProduct {
  id: string
  name: string
  category: { name: string } | null
}

const props = defineProps<{
  products: readonly AssignableProduct[]
  suppliers: ReadonlyArray<{ id: string; name: string }>
  assigning?: boolean
  error?: string | null
}>()

const emit = defineEmits<{ assign: [productIds: string[], supplierId: string] }>()

/**
 * How many rows are drawn at once.
 *
 * Not a page — there is no "next". Assigned products leave the list, so working
 * through the top of it refills from the rest, and anything specific is one
 * search away. A cap is here because 271 rows of checkbox and label is a long
 * scroll for a task that is done fifty at a time anyway.
 */
const VISIBLE_LIMIT = 50

const search = ref('')
const selectedIds = ref<string[]>([])
const targetSupplierId = ref<string | null>(null)

const matching = computed(() => {
  const term = search.value.trim().toLowerCase()
  if (!term) return props.products
  return props.products.filter(
    (product) =>
      product.name.toLowerCase().includes(term) ||
      (product.category?.name ?? '').toLowerCase().includes(term)
  )
})

const visible = computed(() => matching.value.slice(0, VISIBLE_LIMIT))

/**
 * Selection is derived against what is actually on screen rather than stored
 * blind. A product that has just been assigned disappears from the list, and a
 * stale id left in the selection would keep counting towards "3 selected" for
 * something no longer there.
 */
const selected = computed(() => {
  const visibleIds = new Set(visible.value.map((product) => product.id))
  return selectedIds.value.filter((id) => visibleIds.has(id))
})

const allVisibleSelected = computed(
  () => visible.value.length > 0 && selected.value.length === visible.value.length
)

const supplierOptions = computed<SelectOption[]>(() =>
  props.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))
)

const canAssign = computed(
  () => selected.value.length > 0 && Boolean(targetSupplierId.value) && !props.assigning
)

function toggle(productId: string) {
  selectedIds.value = selectedIds.value.includes(productId)
    ? selectedIds.value.filter((id) => id !== productId)
    : [...selectedIds.value, productId]
}

function toggleAllVisible() {
  selectedIds.value = allVisibleSelected.value ? [] : visible.value.map((product) => product.id)
}

function assign() {
  if (!canAssign.value || !targetSupplierId.value) return
  emit('assign', [...selected.value], targetSupplierId.value)
  selectedIds.value = []
}
</script>

<template>
  <div>
    <!-- Nowhere to assign to yet. Said plainly rather than by disabling a
         control and leaving her to work out why. -->
    <p v-if="!suppliers.length" class="text-sm text-slate-600">
      Add a supplier first, then you can point these products at them.
    </p>

    <template v-else>
      <div class="w-full sm:max-w-xs">
        <label for="unassigned-search" class="sr-only">Search unassigned products</label>
        <input
          id="unassigned-search"
          v-model="search"
          type="search"
          placeholder="Search products or categories"
          class="block w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-harbor-500 focus:ring-2 focus:ring-harbor-500/30 focus:outline-none"
        />
      </div>

      <p v-if="!matching.length" class="mt-4 text-sm text-slate-500">
        Nothing matches that. Every other product here already has a supplier.
      </p>

      <template v-else>
        <div class="mt-4 flex items-center gap-2 border-b border-slate-200 pb-2">
          <input
            id="unassigned-select-all"
            type="checkbox"
            class="size-4 rounded border-slate-500 text-harbor-600 focus-visible:ring-2 focus-visible:ring-harbor-500"
            :checked="allVisibleSelected"
            @change="toggleAllVisible"
          />
          <label for="unassigned-select-all" class="text-sm font-medium text-slate-600">
            Select all {{ visible.length }} shown
          </label>
        </div>

        <ul class="divide-y divide-slate-200">
          <li v-for="product in visible" :key="product.id" class="flex items-center gap-3 py-2">
            <input
              :id="`unassigned-${product.id}`"
              type="checkbox"
              class="size-4 shrink-0 rounded border-slate-500 text-harbor-600 focus-visible:ring-2 focus-visible:ring-harbor-500"
              :checked="selected.includes(product.id)"
              @change="toggle(product.id)"
            />
            <label
              :for="`unassigned-${product.id}`"
              class="min-w-0 flex-1 cursor-pointer text-sm text-slate-900"
            >
              {{ product.name }}
              <span v-if="product.category" class="text-slate-500">
                · {{ product.category.name }}
              </span>
            </label>
          </li>
        </ul>

        <p v-if="matching.length > visible.length" class="mt-2 text-sm text-slate-500">
          Showing {{ visible.length }} of {{ matching.length }}. Assign these and the rest move up,
          or search for something specific.
        </p>

        <!--
          Always rendered, disabled when nothing is picked, rather than appearing
          on first selection. A bar that pops into existence pushes the list
          down under the pointer at the exact moment she is clicking through it —
          the same reason the pending-save banner came off the inventory screen.
        -->
        <div
          class="mt-4 flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-end"
        >
          <div class="sm:w-56">
            <UiSelect
              v-model="targetSupplierId"
              label="Assign selected to"
              :options="supplierOptions"
              placeholder="Choose a supplier"
              :disabled="!selected.length"
            />
          </div>
          <UiButton :disabled="!canAssign" :loading="assigning" icon="check" @click="assign">
            Assign {{ selected.length }}
            {{ selected.length === 1 ? 'product' : 'products' }}
          </UiButton>
        </div>

        <p v-if="error" role="alert" class="mt-3 text-sm text-danger-700">{{ error }}</p>
      </template>
    </template>
  </div>
</template>
