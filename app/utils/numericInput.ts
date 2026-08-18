/**
 * Reading the value out of a numeric input.
 *
 * Extracted from InlineNumberCell because the component's own version assumed
 * it was always handed a string, and it is not.
 *
 * WHAT ACTUALLY ARRIVES. Vue's v-model casts the value of an
 * `<input type="number">` to a number by itself — no `.number` modifier
 * required. runtime-dom sets `castToNumber = number || props.type === 'number'`
 * and then runs the value through `looseToNumber`, which is
 * `parseFloat(v)`, falling back to the original when that is NaN. So the bound
 * ref holds:
 *
 *   "12"  typed  ->  12       (a number)
 *   ""    cleared ->  ""       (a string, because parseFloat("") is NaN)
 *   null  initial ->  ""       (whatever format() put there)
 *
 * The cast happens inside Vue's directive, so a `ref<string>` annotation on the
 * bound value type-checks perfectly and is still wrong at runtime. That is why
 * this needs to accept every shape rather than trust a declared type.
 */
export type NumericInputValue = string | number | null | undefined

/**
 * Whether the field is empty.
 *
 * Distinct from "unreadable": blank is a real answer for a par level ("no
 * reorder point") and is rejected further up for stock, where an empty box
 * cannot be told apart from a zero count.
 */
export function isBlankNumericInput(value: NumericInputValue): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'number') return false
  return value.trim() === ''
}

/**
 * The number in the field, or null when there is not one.
 *
 * Null covers both blank and unreadable; callers separate them with
 * isBlankNumericInput, because the two deserve different treatment.
 */
export function parseNumericInput(value: NumericInputValue): number | null {
  if (value === null || value === undefined) return null

  // The common case since Vue has already cast it. NaN and Infinity are
  // reachable through a pasted value, so they are screened out here rather
  // than left to become a stock level.
  if (typeof value === 'number') return Number.isFinite(value) ? value : null

  const trimmed = value.trim()
  if (!trimmed) return null

  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/** The stored value as text for the field. Null renders as an empty cell. */
export function formatNumericInput(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value)
}
