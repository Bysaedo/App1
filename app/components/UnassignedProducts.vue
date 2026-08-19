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

/**
 * Products a bulk action has just picked, pulled to the top so the click has
 * something to show for itself.
 *
 * Held separately from the selection rather than derived from it, because the
 * order must NOT move every time the selection changes — see surface() below.
 */
const surfacedIds = ref<Set<string>>(new Set())

/**
 * Selected-first, then everything else in the order it was already in.
 *
 * Both halves keep their existing relative order, so this reads as the list
 * having been lifted rather than shuffled.
 */
const ordered = computed(() => {
  if (surfacedIds.value.size === 0) return matching.value

  const surfaced: AssignableProduct[] = []
  const rest: AssignableProduct[] = []
  for (const product of matching.value) {
    if (surfacedIds.value.has(product.id)) surfaced.push(product)
    else rest.push(product)
  }
  return [...surfaced, ...rest]
})

const visible = computed(() => ordered.value.slice(0, VISIBLE_LIMIT))

/**
 * Lifts the current selection to the top. Called by the category chips, and by
 * nothing else.
 *
 * A checkbox already shows its own result — the box ticks under the pointer —
 * so reordering on a manual tick would buy no feedback and cost the thing that
 * matters most while ticking: the next row staying where she is about to click.
 * Watching a row leap to the top and the list close up under her hand is how
 * the following click lands on the wrong product, and it does so silently,
 * which is the worst kind of wrong for a screen that assigns suppliers.
 *
 * A chip is the opposite case. It can pick sixty-three products, fifty of them
 * never drawn, and without this nothing on screen moves at all — the click
 * reads as broken. So the rule is: surface where the effect would otherwise be
 * invisible, and hold still where it would not.
 *
 * The alternative was reordering once the clicking stopped. That was rejected
 * because a list that rearranges itself on a timer is unpredictable by
 * construction: she cannot know when it is coming, and the most likely moment
 * for it to fire is just as she starts clicking again.
 *
 * Recomputed from the whole selection rather than from the chip's own products,
 * so a second chip lifts its category without pushing the first one back down —
 * and anything ticked by hand in between rises at the same time.
 */
function surface() {
  surfacedIds.value = new Set(selected.value)
}

/**
 * Categories, counted across every unassigned product rather than the drawn
 * fifty — a chip means "all the Beer", not "the Beer you can currently see".
 *
 * Built from props rather than from the search results for the same reason:
 * chips that reshuffled as she typed would be a different set of buttons every
 * keystroke, and the whole point of them is that the big win is in the same
 * place each time you come back.
 *
 * Ordered by size, so the top-left chip is always the largest remaining
 * saving. On the pilot's real data that is Liquor at 63, and the first five
 * chips cover 197 of 271 products.
 */
interface CategoryGroup {
  /** Category name, or the empty string for products filed under none. */
  key: string
  label: string
  productIds: string[]
}

const categories = computed<CategoryGroup[]>(() => {
  const groups = new Map<string, CategoryGroup>()

  for (const product of props.products) {
    const key = product.category?.name ?? ''
    const group = groups.get(key) ?? {
      key,
      label: product.category?.name ?? 'No category',
      productIds: []
    }
    group.productIds.push(product.id)
    groups.set(key, group)
  }

  return [...groups.values()].sort(
    (a, b) => b.productIds.length - a.productIds.length || a.label.localeCompare(b.label)
  )
})

/**
 * Selection is checked against every unassigned product, not against the rows
 * on screen.
 *
 * It used to be the visible fifty, which was right when clicking a checkbox was
 * the only way to select anything. A category chip picks sixty-three products
 * at once and a search narrows what is drawn, so scoping to the visible window
 * would quietly throw most of a selection away and assign a fraction of what
 * she asked for.
 *
 * What it still does is drop ids that have left the list entirely — an assigned
 * product is gone from props, so it stops counting towards "63 selected" for
 * something no longer there.
 */
const knownIds = computed(() => new Set(props.products.map((product) => product.id)))
const selected = computed(() => selectedIds.value.filter((id) => knownIds.value.has(id)))
const selectedSet = computed(() => new Set(selected.value))

const allVisibleSelected = computed(
  () =>
    visible.value.length > 0 && visible.value.every((product) => selectedSet.value.has(product.id))
)

function isCategorySelected(group: CategoryGroup): boolean {
  return group.productIds.every((id) => selectedSet.value.has(id))
}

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

/**
 * Adds or removes only the rows on screen, leaving any wider selection alone.
 *
 * Clearing everything here would be a trap now that a chip can select beyond
 * the fifty drawn: unticking "select all shown" after picking a category would
 * silently discard the other thirteen.
 */
function toggleAllVisible() {
  const visibleIds = visible.value.map((product) => product.id)
  if (allVisibleSelected.value) {
    const dropping = new Set(visibleIds)
    selectedIds.value = selectedIds.value.filter((id) => !dropping.has(id))
    return
  }
  selectedIds.value = [...new Set([...selectedIds.value, ...visibleIds])]
}

/** Takes a whole category, wherever its products fall in the list. */
function toggleCategory(group: CategoryGroup) {
  if (isCategorySelected(group)) {
    const dropping = new Set(group.productIds)
    selectedIds.value = selectedIds.value.filter((id) => !dropping.has(id))
  } else {
    selectedIds.value = [...new Set([...selectedIds.value, ...group.productIds])]
  }
  surface()
}

function clearSelection() {
  selectedIds.value = []
  surfacedIds.value = new Set()
}

function assign() {
  if (!canAssign.value || !targetSupplierId.value) return
  emit('assign', [...selected.value], targetSupplierId.value)
  selectedIds.value = []
  // The lifted rows are the ones about to leave the list; holding the order
  // would keep a gap at the top where they used to be.
  surfacedIds.value = new Set()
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
      <!--
        Whole categories, first, because this is the only control on the screen
        that scales to the number she is actually facing. 271 products is six
        passes of ticking fifty boxes; it is five chips and five assigns.

        These deliberately do not look like the filter chips on the inventory
        list even though they sit in the same place on the page. Those narrow
        what is shown; these pick things to act on, which is a different promise
        to make with the same shape. The tick is what says so — a selected chip
        has taken sixty-three products with it, not hidden the rest.
      -->
      <div v-if="categories.length > 1">
        <p class="text-sm text-slate-600">
          Take a whole category at once, then choose who supplies it.
        </p>
        <div class="mt-2 flex flex-wrap gap-2">
          <button
            v-for="group in categories"
            :key="group.key"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
            :class="
              isCategorySelected(group)
                ? 'bg-harbor-500 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-500 ring-inset hover:bg-slate-100'
            "
            :aria-pressed="isCategorySelected(group)"
            @click="toggleCategory(group)"
          >
            <AppIcon
              v-if="isCategorySelected(group)"
              name="check"
              class="size-3.5 shrink-0"
              aria-hidden="true"
            />
            {{ group.label }}
            <span class="tabular-figures">({{ group.productIds.length }})</span>
          </button>
        </div>
      </div>

      <div class="mt-4 w-full sm:max-w-xs">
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

        <!--
          Only the move is animated. Rows entering and leaving do so instantly,
          which keeps the list exactly fifty rows tall throughout — a lifted
          selection must not change the height of anything around it.
        -->
        <TransitionGroup
          tag="ul"
          class="divide-y divide-slate-200"
          move-class="transition-transform duration-200 ease-out motion-reduce:transition-none"
        >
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
        </TransitionGroup>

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
          <!--
            Always rendered and merely disabled, like the bar around it. It also
            has to exist: a chip can select products that are not on screen, so
            there must be one obvious way to put a selection back that does not
            involve finding every row again.
          -->
          <UiButton
            variant="ghost"
            :disabled="!selected.length || assigning"
            @click="clearSelection"
          >
            Clear
          </UiButton>
        </div>

        <p v-if="error" role="alert" class="mt-3 text-sm text-danger-700">{{ error }}</p>
      </template>
    </template>
  </div>
</template>
