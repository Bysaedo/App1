<script lang="ts">
export interface SelectOption {
  value: string | number
  label: string
  disabled?: boolean
}
</script>

<script setup lang="ts">
/**
 * A native <select>, deliberately.
 *
 * A custom listbox would give tighter visual control, but the native control
 * gets the platform picker on a phone — the big scrollable wheel that is far
 * easier to hit one-handed behind a bar than a bespoke dropdown, and that is
 * keyboard and screen-reader correct for free. Simplicity is the product.
 *
 * Only the chevron is custom, via appearance-none, so it matches the brand
 * rather than the OS.
 */
withDefaults(
  defineProps<{
    label: string
    options: SelectOption[]
    helper?: string
    error?: string
    /** Shown as a disabled first option when the model is empty. */
    placeholder?: string
    disabled?: boolean
    required?: boolean
  }>(),
  { placeholder: undefined }
)

const model = defineModel<string | number | null>()
</script>

<template>
  <UiField :label="label" :helper="helper" :error="error" :required="required">
    <template #default="{ id, describedBy, invalid }">
      <div class="relative">
        <select
          :id="id"
          v-model="model"
          :disabled="disabled"
          :required="required"
          :aria-describedby="describedBy"
          :aria-invalid="invalid || undefined"
          class="block w-full appearance-none rounded-md border bg-white py-2 pr-10 pl-3 text-sm text-slate-900 transition-colors focus:ring-2 focus:outline-none disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
          :class="
            invalid
              ? 'border-danger-500 focus:border-danger-500 focus:ring-danger-500/30'
              : 'border-slate-500 focus:border-harbor-500 focus:ring-harbor-500/30'
          "
        >
          <option v-if="placeholder" :value="null" disabled>{{ placeholder }}</option>
          <option
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            :disabled="option.disabled"
          >
            {{ option.label }}
          </option>
        </select>

        <AppIcon
          name="chevron-down"
          class="pointer-events-none absolute inset-y-0 right-3 my-auto size-4 text-slate-500"
        />
      </div>
    </template>
  </UiField>
</template>
