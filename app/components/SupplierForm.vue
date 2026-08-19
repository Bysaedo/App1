<script setup lang="ts">
import type { SelectOption } from './ui/Select.vue'
import {
  ORDER_METHODS,
  validateSupplier,
  isDuplicateName,
  type OrderMethod,
  type SupplierFormValues
} from '~/utils/suppliers'

/**
 * Add / edit form for a supplier, shared by both so the two cannot drift.
 *
 * Only the name is required, and that is the whole point of the screen. A
 * competitor asks which of its partnered distributors you use; this asks what
 * you call them. Someone who buys limes from a man at the market should be able
 * to write "Market — limes guy" and get on with the count, and fill in the
 * phone number the week they finally ask for it.
 *
 * So the contact and order-method fields carry no validation at all, and a
 * duplicate name is a note rather than a block: a venue dealing with two
 * Coca-Cola depots is entitled to two suppliers called Coca-Cola, and only the
 * user knows whether this is that or a slip.
 */
const props = defineProps<{
  modelValue: SupplierFormValues
  /** Names already in use, for the duplicate note. Excludes the one being edited. */
  existingNames?: readonly string[]
  saving?: boolean
  submitLabel: string
}>()

const emit = defineEmits<{
  'update:modelValue': [SupplierFormValues]
  submit: []
  cancel: []
}>()

function set<K extends keyof SupplierFormValues>(key: K, value: SupplierFormValues[K]) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

const methodOptions: SelectOption[] = ORDER_METHODS.map((method) => ({
  value: method.value,
  label: method.label
}))

/** Shown under the method so the choice reads as a habit, not a protocol. */
const methodHint = computed(
  () =>
    ORDER_METHODS.find((method) => method.value === props.modelValue.order_method)?.hint ??
    'However you actually place the order.'
)

const validationError = computed(() => validateSupplier(props.modelValue))

const duplicateWarning = computed(() =>
  isDuplicateName(props.modelValue.name, props.existingNames ?? [])
    ? 'You already have a supplier with this name. That is allowed — two depots can share one.'
    : null
)

function submit() {
  if (validationError.value) return
  emit('submit')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="submit">
    <UiInput
      :model-value="modelValue.name"
      label="Name"
      required
      placeholder="Whatever you call them"
      :helper="duplicateWarning ?? 'Anyone you order from. No approved list, no catalogue.'"
      @update:model-value="set('name', String($event ?? ''))"
    />

    <UiInput
      :model-value="modelValue.contact"
      label="Contact"
      helper="Phone, email, a rep's name — whatever gets you to them. Optional."
      placeholder="e.g. Dave — 555 0142"
      @update:model-value="set('contact', String($event ?? ''))"
    />

    <UiSelect
      :model-value="modelValue.order_method"
      label="How you order"
      :options="methodOptions"
      placeholder="Not recorded"
      :helper="methodHint"
      @update:model-value="set('order_method', ($event as OrderMethod | null) ?? null)"
    />

    <UiInput
      :model-value="modelValue.order_note"
      label="Ordering note"
      helper="The bit that never fits a field — e.g. “Rep stops by Thursdays”, “ring before 10am”."
      placeholder="Rep stops by Thursdays"
      @update:model-value="set('order_note', String($event ?? ''))"
    />

    <p v-if="validationError" role="alert" class="text-sm text-danger-700">
      {{ validationError }}
    </p>

    <div class="flex flex-wrap gap-3">
      <UiButton type="submit" :loading="saving" :disabled="Boolean(validationError)">
        {{ submitLabel }}
      </UiButton>
      <UiButton variant="ghost" type="button" @click="emit('cancel')">Cancel</UiButton>
    </div>
  </form>
</template>
