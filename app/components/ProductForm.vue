<script setup lang="ts">
import type { SelectOption } from './ui/Select.vue'
import { STOCK_UNITS } from '~~/scripts/lib/parseInventory'

/**
 * Add / edit form for a product, shared by both pages so the two cannot drift.
 *
 * Category and supplier are dropdowns over real rows, never free text — a typo
 * would otherwise create a shadow category that splits the inventory list in
 * two. Suppliers stay vendor-agnostic: the list is whatever the venue has
 * entered, with no catalogue behind it.
 *
 * Stock is absent by design. It is a ledger balance, not a property of the
 * product, and it is changed by recording a count on the product's own page.
 */
export interface ProductFormValues {
  name: string
  category_id: string | null
  supplier_id: string | null
  stock_unit: string
  pack_size: number | null
  par_min: number | null
  par_max: number | null
  bottle_size_ml: number | null
  pour_size_oz: number | null
}

const props = defineProps<{
  modelValue: ProductFormValues
  categories: Array<{ id: string; name: string; parent_id: string | null }>
  suppliers: Array<{ id: string; name: string }>
  saving?: boolean
  submitLabel: string
}>()

const emit = defineEmits<{
  'update:modelValue': [ProductFormValues]
  submit: []
  cancel: []
}>()

const form = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value)
})

function set<K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

/** Only sub-categories are offered: a product belongs to a group, not to "Food". */
const categoryOptions = computed<SelectOption[]>(() => {
  const byId = new Map(props.categories.map((c) => [c.id, c]))
  return props.categories
    .map((category) => {
      const parent = category.parent_id ? byId.get(category.parent_id) : null
      return {
        value: category.id,
        label: parent ? `${parent.name} › ${category.name}` : category.name
      }
    })
    .sort((a, b) => a.label.localeCompare(b.label))
})

const supplierOptions = computed<SelectOption[]>(() =>
  props.suppliers.map((s) => ({ value: s.id, label: s.name }))
)

const unitOptions: SelectOption[] = STOCK_UNITS.map((unit) => ({ value: unit, label: unit }))

const selectedCategoryName = computed(
  () => props.categories.find((c) => c.id === props.modelValue.category_id)?.name ?? null
)

/**
 * Bottle and pour sizes appear for liquor categories — and also whenever the
 * product already has values in them, so re-categorising something can never
 * strand data in fields the form refuses to show.
 */
const showLiquorFields = computed(
  () =>
    isLiquorCategoryName(selectedCategoryName.value) ||
    props.modelValue.bottle_size_ml !== null ||
    props.modelValue.pour_size_oz !== null
)

/** Surfaced before submitting so the database's own constraints are never the first thing the user hears from. */
const validationError = computed(() => {
  const v = props.modelValue
  if (!v.name.trim()) return 'Give the product a name.'
  if (!v.category_id) return 'Choose a category.'
  if (v.pack_size !== null && v.pack_size <= 0) return 'Pack size must be more than zero.'
  if (v.par_min !== null && v.par_min < 0) return 'Par minimum cannot be negative.'
  if (v.par_max !== null && v.par_max < 0) return 'Par maximum cannot be negative.'
  if (v.par_min !== null && v.par_max !== null && v.par_max < v.par_min) {
    return 'Par maximum must be at least the minimum.'
  }
  if (v.bottle_size_ml !== null && v.bottle_size_ml <= 0)
    return 'Bottle size must be more than zero.'
  if (v.pour_size_oz !== null && v.pour_size_oz <= 0) return 'Pour size must be more than zero.'
  return null
})

defineExpose({ validationError })

function onSubmit() {
  if (validationError.value) return
  emit('submit')
}
</script>

<template>
  <form class="space-y-6" novalidate @submit.prevent="onSubmit">
    <UiCard title="Details">
      <div class="grid gap-5 sm:grid-cols-2">
        <div class="sm:col-span-2">
          <UiInput
            :model-value="form.name"
            label="Name"
            required
            placeholder="e.g. Bombay Sapphire"
            @update:model-value="set('name', String($event ?? ''))"
          />
        </div>

        <UiSelect
          :model-value="form.category_id"
          label="Category"
          required
          :options="categoryOptions"
          placeholder="Choose a category"
          helper="Groups the product in the inventory list."
          @update:model-value="set('category_id', $event === null ? null : String($event))"
        />

        <UiSelect
          :model-value="form.supplier_id"
          label="Supplier"
          :options="supplierOptions"
          placeholder="No supplier yet"
          helper="Who you order this from. Can be filled in later."
          @update:model-value="set('supplier_id', $event === null ? null : String($event))"
        />
      </div>
    </UiCard>

    <UiCard title="Units" description="How you count this product on the shelf.">
      <div class="grid gap-5 sm:grid-cols-2">
        <UiSelect
          :model-value="form.stock_unit"
          label="Stock unit"
          required
          :options="unitOptions"
          @update:model-value="set('stock_unit', String($event ?? 'each'))"
        />

        <UiInput
          :model-value="form.pack_size"
          label="Pack size"
          type="number"
          :min="0"
          :step="1"
          helper="Items inside one unit, e.g. 8 for a bag of 8. Leave blank if it is not packed."
          @update:model-value="set('pack_size', $event === null ? null : Number($event))"
        />

        <template v-if="showLiquorFields">
          <UiInput
            :model-value="form.bottle_size_ml"
            label="Bottle size"
            type="number"
            suffix="ml"
            :min="0"
            :step="50"
            helper="Used to work out servings per bottle."
            @update:model-value="set('bottle_size_ml', $event === null ? null : Number($event))"
          />
          <UiInput
            :model-value="form.pour_size_oz"
            label="Pour size"
            type="number"
            suffix="oz"
            :min="0"
            :step="0.25"
            helper="A standard pour. Both fields are needed to count servings."
            @update:model-value="set('pour_size_oz', $event === null ? null : Number($event))"
          />
        </template>
      </div>
    </UiCard>

    <UiCard
      title="Par levels"
      description="When stock reaches the minimum, the product is suggested for reorder up to the maximum."
    >
      <div class="grid gap-5 sm:grid-cols-2">
        <UiInput
          :model-value="form.par_min"
          label="Par minimum"
          type="number"
          :min="0"
          helper="Leave blank and this product is never suggested for reorder."
          @update:model-value="set('par_min', $event === null ? null : Number($event))"
        />
        <UiInput
          :model-value="form.par_max"
          label="Par maximum"
          type="number"
          :min="0"
          helper="The level orders are topped back up to."
          @update:model-value="set('par_max', $event === null ? null : Number($event))"
        />
      </div>
    </UiCard>

    <p
      v-if="validationError"
      role="alert"
      class="rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
    >
      {{ validationError }}
    </p>

    <div class="flex items-center gap-3">
      <UiButton type="submit" :loading="saving" :disabled="Boolean(validationError)">
        {{ submitLabel }}
      </UiButton>
      <UiButton type="button" variant="ghost" @click="emit('cancel')">Cancel</UiButton>
    </div>
  </form>
</template>
