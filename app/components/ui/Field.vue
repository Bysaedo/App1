<script setup lang="ts">
/**
 * Label-above / control / helper-below scaffolding, shared by every form control.
 *
 * It exists mainly to own the accessibility wiring in one place: generating the
 * id, associating the label, and pointing aria-describedby at whichever of
 * helper or error is currently rendered. Duplicating that per control is how
 * inputs quietly end up with unlabelled or mis-described fields.
 *
 * The wiring is handed to the control through slot props rather than guessed at,
 * so the control stays a plain element the consumer can pass native attrs to.
 */
const props = defineProps<{
  label: string
  helper?: string
  error?: string
  required?: boolean
  /** Supply to override the generated id (e.g. to match an external <label>). */
  id?: string
}>()

// Nuxt's useId is SSR-safe: the same id is produced on server and client, so
// the label association survives hydration.
const generatedId = useId()
const fieldId = computed(() => props.id ?? generatedId)
const helperId = computed(() => `${fieldId.value}-helper`)
const errorId = computed(() => `${fieldId.value}-error`)

/**
 * Error replaces helper rather than stacking below it — one message at a time
 * keeps the field quiet, and an error that needs the helper to make sense is an
 * error that is not written clearly enough.
 */
const describedBy = computed(() => {
  if (props.error) return errorId.value
  if (props.helper) return helperId.value
  return undefined
})
</script>

<template>
  <div>
    <label :for="fieldId" class="block text-sm font-medium text-slate-600">
      {{ label }}
      <span v-if="required" class="text-danger-600" aria-hidden="true">*</span>
      <span v-if="required" class="sr-only">(required)</span>
    </label>

    <div class="mt-1">
      <slot
        :id="fieldId"
        :described-by="describedBy"
        :invalid="Boolean(error)"
        :required="Boolean(required)"
      />
    </div>

    <p v-if="error" :id="errorId" role="alert" class="mt-1.5 text-sm text-danger-700">
      {{ error }}
    </p>
    <p v-else-if="helper" :id="helperId" class="mt-1.5 text-sm text-slate-500">
      {{ helper }}
    </p>
  </div>
</template>
