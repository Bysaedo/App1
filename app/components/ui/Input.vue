<script setup lang="ts">
/**
 * Text and number input.
 *
 * Border is slate-500 rather than the lighter slate-300 used for dividers:
 * WCAG 1.4.11 asks for 3:1 on the boundary that identifies a control, and
 * slate-300 measures 1.30:1. See the contrast notes in assets/css/main.css.
 *
 * Numbers are NOT right-aligned here. Right alignment is for tabular data,
 * where a column of figures is compared down the page; in a form the value is
 * read left-to-right beside its label like any other field.
 */
const props = withDefaults(
  defineProps<{
    label: string
    type?: 'text' | 'number' | 'email' | 'password' | 'tel'
    helper?: string
    error?: string
    placeholder?: string
    disabled?: boolean
    required?: boolean
    /** Trailing unit, e.g. "bottles". Decorative — hidden from screen readers. */
    suffix?: string
    min?: number
    max?: number
    step?: number
  }>(),
  { type: 'text' }
)

const model = defineModel<string | number | null>()

/**
 * Number fields emit a number (or null when cleared) rather than the raw string,
 * so quantities arrive at the ledger already typed. valueAsNumber is NaN for
 * partial input like "1e", which is normalised to null instead of leaking NaN.
 */
function onInput(event: Event) {
  const el = event.target as HTMLInputElement
  if (props.type === 'number') {
    if (el.value === '') return void (model.value = null)
    const parsed = el.valueAsNumber
    model.value = Number.isNaN(parsed) ? null : parsed
    return
  }
  model.value = el.value
}
</script>

<template>
  <UiField :label="label" :helper="helper" :error="error" :required="required">
    <template #default="{ id, describedBy, invalid }">
      <div class="relative">
        <input
          :id="id"
          :value="model"
          :type="type"
          :placeholder="placeholder"
          :disabled="disabled"
          :required="required"
          :min="min"
          :max="max"
          :step="step"
          :aria-describedby="describedBy"
          :aria-invalid="invalid || undefined"
          :inputmode="type === 'number' ? 'decimal' : undefined"
          class="block w-full rounded-md border bg-white px-3 py-2 text-sm text-slate-900 transition-colors placeholder:text-slate-500 focus:ring-2 focus:outline-none disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
          :class="[
            invalid
              ? 'border-danger-500 focus:border-danger-500 focus:ring-danger-500/30'
              : 'border-slate-500 focus:border-harbor-500 focus:ring-harbor-500/30',
            suffix && 'pr-16'
          ]"
          @input="onInput"
        />
        <span
          v-if="suffix"
          class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-500"
          aria-hidden="true"
        >
          {{ suffix }}
        </span>
      </div>
    </template>
  </UiField>
</template>
