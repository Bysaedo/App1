<script setup lang="ts">
import type { ProductFormValues } from '~/components/ProductForm.vue'
import type { Product } from '~/composables/useProducts'

/**
 * One product: its details, and the place stock actually changes.
 *
 * Stock is updated by recording what is on the shelf, not by typing a new
 * balance. That routes through apply_count, which writes the DIFFERENCE as a
 * ledger transaction — so the number moves for a reason that stays on the
 * record, and products.current_stock is never written to directly.
 */
const route = useRoute()
const productId = computed(() => String(route.params.id))

const { products, status, error, updateProduct, deleteProduct, refresh } = useProducts()
const { categories } = useCategories()
const { suppliers } = useSuppliers()
const { applyCount } = useInventory()

const product = computed<Product | undefined>(() =>
  products.value.find((p) => p.id === productId.value)
)

useHead(() => ({ title: `${product.value?.name ?? 'Product'} · KitchenOps` }))

function toFormValues(source: Product): ProductFormValues {
  return {
    name: source.name,
    category_id: source.category_id,
    supplier_id: source.supplier_id,
    stock_unit: source.stock_unit,
    pack_size: source.pack_size,
    par_min: source.par_min,
    par_max: source.par_max,
    bottle_size_ml: source.bottle_size_ml,
    pour_size_oz: source.pour_size_oz
  }
}

const EMPTY_FORM: ProductFormValues = {
  name: '',
  category_id: null,
  supplier_id: null,
  stock_unit: 'each',
  pack_size: null,
  par_min: null,
  par_max: null,
  bottle_size_ml: null,
  pour_size_oz: null
}

/** Holds the user's edits; null means "nothing typed yet, mirror the product". */
const draft = ref<ProductFormValues | null>(null)

/**
 * Derived rather than filled by a watcher.
 *
 * A watchEffect seeded this originally, and it left the form empty on the
 * server: the effect runs once at setup, before useAsyncData has resolved, and
 * there is no update cycle during SSR to run it again. The whole page rendered
 * blank as a result. A computed is evaluated at render time, so it always sees
 * the resolved product.
 */
const form = computed<ProductFormValues>({
  get: () => draft.value ?? (product.value ? toFormValues(product.value) : EMPTY_FORM),
  set: (value) => {
    draft.value = value
  }
})

const saving = ref(false)
const saveError = ref<string | null>(null)
const savedAt = ref<number | null>(null)

async function save() {
  if (!form.value) return
  saving.value = true
  saveError.value = null
  try {
    await updateProduct(productId.value, {
      name: form.value.name.trim(),
      category_id: form.value.category_id,
      supplier_id: form.value.supplier_id,
      stock_unit: form.value.stock_unit,
      pack_size: form.value.pack_size,
      par_min: form.value.par_min,
      par_max: form.value.par_max,
      bottle_size_ml: form.value.bottle_size_ml,
      pour_size_oz: form.value.pour_size_oz
    })
    savedAt.value = Date.now()
  } catch (cause) {
    saveError.value = cause instanceof Error ? cause.message : 'Could not save the product.'
  } finally {
    saving.value = false
  }
}

// --- stock ----------------------------------------------------------------
const countedQty = ref<string | number | null>(null)
const counting = ref(false)
const countError = ref<string | null>(null)
const countResult = ref<string | null>(null)

const countDelta = computed(() => {
  if (countedQty.value === null || countedQty.value === '') return null
  const counted = Number(countedQty.value)
  if (!Number.isFinite(counted)) return null
  return counted - Number(product.value?.current_stock ?? 0)
})

async function recordCount() {
  const counted = Number(countedQty.value)
  if (!Number.isFinite(counted) || counted < 0) {
    countError.value = 'Enter the quantity that is on the shelf.'
    return
  }

  counting.value = true
  countError.value = null
  countResult.value = null
  try {
    const result = await applyCount([{ product_id: productId.value, counted_qty: counted }])
    await refresh()
    countResult.value =
      result.adjustments_written === 0
        ? 'Counted — the records already matched.'
        : `Counted — stock updated to ${counted}.`
    countedQty.value = null
  } catch (cause) {
    countError.value = cause instanceof Error ? cause.message : 'Could not record the count.'
  } finally {
    counting.value = false
  }
}

// Navigating between two products reuses this component, so unsaved edits must
// not follow the user to the next one.
watch(productId, () => {
  draft.value = null
  savedAt.value = null
  countResult.value = null
  countedQty.value = null
})

// --- delete ---------------------------------------------------------------
const confirmingDelete = ref(false)
const deleting = ref(false)
const deleteError = ref<string | null>(null)

async function remove() {
  deleting.value = true
  deleteError.value = null
  try {
    await deleteProduct(productId.value)
    await navigateTo('/inventory')
  } catch (cause) {
    // A product with stock history cannot be deleted — the ledger's foreign key
    // is ON DELETE RESTRICT, because history you can erase is not history.
    deleteError.value = cause instanceof Error ? cause.message : 'Could not delete this product.'
    confirmingDelete.value = false
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="max-w-3xl">
    <NuxtLink
      to="/inventory"
      class="text-sm font-medium text-harbor-600 hover:underline focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
    >
      ← Back to inventory
    </NuxtLink>

    <div v-if="status === 'pending'" class="mt-6 animate-pulse space-y-3">
      <div class="h-8 w-64 rounded bg-slate-200"></div>
      <div class="h-40 rounded-lg bg-slate-200"></div>
    </div>

    <div
      v-else-if="error"
      role="alert"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
    >
      <p class="text-sm font-medium text-danger-700">Couldn't load this product</p>
      <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="refresh()">Try again</UiButton>
    </div>

    <UiEmptyState
      v-else-if="!product"
      class="mt-6"
      icon="package"
      title="Product not found"
      description="It may have been deleted, or the link may be wrong."
      action-label="Back to inventory"
      action-to="/inventory"
    />

    <template v-else>
      <div class="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold text-slate-900">{{ product.name }}</h1>
          <p class="mt-1 text-sm text-slate-500">
            {{ product.category?.name ?? 'Uncategorised' }} · {{ describeUnit(product) }}
          </p>
        </div>
        <UiBadge :status="stockStatus(product)" />
      </div>

      <!-- Stock first: it is what someone opening this page usually came to change. -->
      <UiCard class="mt-6" title="Stock" description="Record what is actually on the shelf.">
        <div class="flex flex-wrap items-end gap-6">
          <div>
            <p class="text-sm text-slate-500">On hand</p>
            <p class="tabular-figures mt-1 text-3xl font-semibold text-slate-900">
              {{ product.current_stock }}
            </p>
          </div>

          <div class="min-w-48 flex-1">
            <UiInput
              v-model="countedQty"
              label="Counted quantity"
              type="number"
              :min="0"
              :step="0.25"
              placeholder="e.g. 7"
              :helper="
                countDelta === null
                  ? 'Enter what you counted; the difference is recorded for you.'
                  : countDelta === 0
                    ? 'Matches the current record.'
                    : `${countDelta > 0 ? 'Adds' : 'Removes'} ${Math.abs(countDelta)}.`
              "
            />
          </div>

          <UiButton :loading="counting" :disabled="countedQty === null" @click="recordCount">
            Record count
          </UiButton>
        </div>

        <p
          v-if="countError"
          role="alert"
          class="mt-3 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
        >
          {{ countError }}
        </p>
        <p
          v-else-if="countResult"
          role="status"
          class="mt-3 rounded-md border border-success-200 bg-success-50 px-3 py-2 text-sm text-success-700"
        >
          {{ countResult }}
        </p>
      </UiCard>

      <h2 class="mt-8 text-lg font-semibold text-slate-900">Details</h2>

      <p
        v-if="saveError"
        role="alert"
        class="mt-3 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
      >
        {{ saveError }}
      </p>
      <p
        v-else-if="savedAt"
        role="status"
        class="mt-3 rounded-md border border-success-200 bg-success-50 px-3 py-2 text-sm text-success-700"
      >
        Saved.
      </p>

      <ProductForm
        v-model="form"
        class="mt-4"
        :categories="categories"
        :suppliers="suppliers"
        :saving="saving"
        submit-label="Save changes"
        @submit="save"
        @cancel="navigateTo('/inventory')"
      />

      <UiCard class="mt-8" title="Delete product">
        <p class="text-sm text-slate-600">
          A product that has stock history cannot be deleted — its ledger entries are the record of
          what happened.
        </p>

        <p
          v-if="deleteError"
          role="alert"
          class="mt-3 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
        >
          {{ deleteError }}
        </p>

        <div class="mt-4 flex items-center gap-3">
          <template v-if="!confirmingDelete">
            <UiButton variant="outline" icon="trash-2" @click="confirmingDelete = true">
              Delete
            </UiButton>
          </template>
          <template v-else>
            <UiButton variant="destructive" :loading="deleting" @click="remove">
              Yes, delete {{ product.name }}
            </UiButton>
            <UiButton variant="ghost" @click="confirmingDelete = false">Keep it</UiButton>
          </template>
        </div>
      </UiCard>
    </template>
  </div>
</template>
