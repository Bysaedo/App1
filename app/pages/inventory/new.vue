<script setup lang="ts">
import type { ProductFormValues } from '~/components/ProductForm.vue'

useHead({ title: 'Add product · KitchenOps' })

const { createProduct } = useProducts()
const { categories, status: categoryStatus } = useCategories()
const { suppliers, status: supplierStatus } = useSuppliers()

const form = ref<ProductFormValues>({
  name: '',
  category_id: null,
  supplier_id: null,
  stock_unit: 'each',
  pack_size: null,
  par_min: null,
  par_max: null,
  bottle_size_ml: null,
  pour_size_oz: null
})

const saving = ref(false)
const saveError = ref<string | null>(null)

const loading = computed(
  () => categoryStatus.value === 'pending' || supplierStatus.value === 'pending'
)

async function save() {
  saving.value = true
  saveError.value = null
  try {
    // No opening stock here. A new product starts at nothing and gets its first
    // quantity from a count or a delivery, so that every unit on the shelf can
    // be traced to a ledger entry rather than appearing with the record.
    const created = await createProduct({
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
    await navigateTo(`/inventory/${created.id}`)
  } catch (cause) {
    saveError.value = cause instanceof Error ? cause.message : 'Could not save the product.'
  } finally {
    saving.value = false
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

    <h1 class="mt-2 text-2xl font-semibold text-slate-900">Add product</h1>
    <p class="mt-1 text-sm text-slate-500">
      Stock is recorded separately, once the product exists.
    </p>

    <div v-if="loading" class="mt-6 animate-pulse space-y-3">
      <div class="h-40 rounded-lg bg-slate-200"></div>
      <div class="h-40 rounded-lg bg-slate-200"></div>
    </div>

    <template v-else>
      <p
        v-if="saveError"
        role="alert"
        class="mt-6 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
      >
        {{ saveError }}
      </p>

      <ProductForm
        v-model="form"
        class="mt-6"
        :categories="categories"
        :suppliers="suppliers"
        :saving="saving"
        submit-label="Add product"
        @submit="save"
        @cancel="navigateTo('/inventory')"
      />
    </template>
  </div>
</template>
