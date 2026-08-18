<script setup lang="ts">
import {
  parseNumericInput,
  isBlankNumericInput,
  formatNumericInput,
  type NumericInputValue
} from '~/utils/numericInput'

/**
 * One editable number in the inventory table.
 *
 * Rendered as a real input at all times rather than a value that swaps to an
 * input when clicked. During a count the manager types sixty numbers in a row,
 * and a click-to-activate step would double the work for the flow this screen
 * exists to serve. It is styled flat so a table of them still reads as a table,
 * and shows its edges on hover and focus.
 *
 * Keyboard behaviour follows a spreadsheet, because that is what this replaces:
 *   Tab / Enter / ArrowDown   commit and move DOWN the same column
 *   Shift+Tab / ArrowUp       commit and move UP the same column
 *   Escape                    abandon the edit and restore the stored value
 *
 * Moving down a column rather than across a row is the point: a shelf walk is a
 * pass down the stock column, and filling in reorder points is a pass down par.
 * Tabbing across would put two irrelevant fields between every product.
 */
const props = defineProps<{
  /** Stored value; null renders as an empty cell. */
  modelValue: number | null
  /** Groups cells into a column for keyboard navigation. */
  column: string
  label: string
  /** Shown faintly when empty — used to invite par levels to be filled in. */
  placeholder?: string
  min?: number
  step?: number
  disabled?: boolean
}>()

const emit = defineEmits<{
  /** Fired on blur, Enter, or arrow navigation — never per keystroke. */
  commit: [number | null]
  cancel: []
}>()

const input = useTemplateRef<HTMLInputElement>('input')

/**
 * What is being typed. Kept local so a half-typed "1" of "12" never gets saved.
 *
 * Typed as NumericInputValue rather than string because that is what actually
 * lands here: Vue's v-model casts the value of an `<input type="number">` to a
 * number by itself, so this holds a number while the field has digits in it and
 * the empty string when it does not. It was declared `ref<string>` originally,
 * which type-checked cleanly and threw on the first keystroke.
 */
const draft = ref<NumericInputValue>(formatNumericInput(props.modelValue))
const editing = ref(false)

// While the user is not in the field, follow the stored value — it moves when a
// save lands, or when the list reconciles.
watch(
  () => props.modelValue,
  (value) => {
    if (!editing.value) draft.value = formatNumericInput(value)
  }
)

function commit() {
  const parsed = parseNumericInput(draft.value)

  // Blank and unreadable both parse to null but mean different things. Blank is
  // a real answer — no reorder point for a par, rejected upstream for stock.
  // Unreadable is a typo, so the field goes back to what was stored rather than
  // quietly clearing a value she did not mean to clear.
  if (parsed === null && !isBlankNumericInput(draft.value)) {
    draft.value = formatNumericInput(props.modelValue)
    return
  }

  if (parsed !== props.modelValue) emit('commit', parsed)
}

function onFocus() {
  editing.value = true
  // Selecting on focus means typing replaces the old count instead of appending
  // to it — the difference between "7" and "127" when tabbing at speed.
  input.value?.select()
}

function onBlur() {
  editing.value = false
  commit()
}

/** Finds the next cell in the same column, in document order. */
function move(direction: 1 | -1) {
  const cells = Array.from(
    document.querySelectorAll<HTMLInputElement>(`input[data-column="${props.column}"]`)
  ).filter((element) => !element.disabled)

  const index = cells.indexOf(input.value as HTMLInputElement)
  if (index === -1) return false

  const next = cells[index + direction]
  if (!next) return false

  next.focus()
  return true
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    draft.value = formatNumericInput(props.modelValue)
    editing.value = false
    emit('cancel')
    input.value?.blur()
    return
  }

  if (event.key === 'Enter' || event.key === 'ArrowDown') {
    event.preventDefault()
    commit()
    // Blur first so the commit is settled before focus lands elsewhere.
    editing.value = false
    if (!move(1)) input.value?.blur()
    return
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault()
    commit()
    editing.value = false
    if (!move(-1)) input.value?.blur()
    return
  }

  if (event.key === 'Tab') {
    // Only hijack Tab within a column that has somewhere else to go, so the
    // last cell still releases focus to the rest of the page normally.
    const direction = event.shiftKey ? -1 : 1
    commit()
    editing.value = false
    if (move(direction)) event.preventDefault()
  }
}

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <input
    ref="input"
    v-model="draft"
    :data-column="column"
    :aria-label="label"
    :placeholder="placeholder"
    :min="min"
    :step="step"
    :disabled="disabled"
    type="number"
    inputmode="decimal"
    class="inline-cell"
    @focus="onFocus"
    @blur="onBlur"
    @keydown="onKeydown"
  />
</template>
