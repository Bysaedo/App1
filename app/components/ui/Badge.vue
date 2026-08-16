<script lang="ts">
/**
 * Stock status badge.
 *
 * Two hard rules from CLAUDE.md live in this component:
 *
 *  1. Never colour alone. The label is not optional and cannot be emptied —
 *     colour is a redundant cue on top of words, never the only cue. That is
 *     both an accessibility requirement and a sunlight-readability one, since
 *     this gets read on a phone outdoors at a golf course.
 *
 *  2. Status colours mean stock state and nothing else. Amber is low, red is
 *     out, green is in stock, blue is on order. The `neutral` variant exists
 *     precisely so that non-stock labels (a draft, a category) have somewhere
 *     to go that isn't a status colour — without it, those labels inevitably
 *     borrow one and the vocabulary stops meaning anything.
 *
 * Text uses the 700 step on the 50 tint, which measures 7.4:1 to 10.2:1.
 */
export type BadgeStatus = 'in-stock' | 'low' | 'out' | 'on-order' | 'neutral'

export const BADGE_DEFAULT_LABEL: Record<BadgeStatus, string> = {
  'in-stock': 'In stock',
  low: 'Low',
  out: 'Out',
  'on-order': 'On order',
  neutral: 'Draft'
}
</script>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    status: BadgeStatus
    /** Overrides the default wording. Cannot be blank — see rule 1 above. */
    label?: string
    size?: 'sm' | 'md'
  }>(),
  { size: 'md' }
)

const STATUS: Record<BadgeStatus, string> = {
  'in-stock': 'bg-success-50 text-success-700 ring-success-200',
  low: 'bg-warning-50 text-warning-700 ring-warning-200',
  out: 'bg-danger-50 text-danger-700 ring-danger-200',
  'on-order': 'bg-harbor-50 text-harbor-700 ring-harbor-200',
  neutral: 'bg-slate-100 text-slate-600 ring-slate-300'
}

const SIZE = {
  sm: 'px-2 py-0.5 text-xs',
  md: 'px-2.5 py-1 text-xs'
}

// Falls back rather than rendering an unlabelled swatch.
const text = computed(() => props.label?.trim() || BADGE_DEFAULT_LABEL[props.status])
</script>

<template>
  <span
    class="inline-flex items-center rounded-full font-medium whitespace-nowrap ring-1 ring-inset"
    :class="[STATUS[status], SIZE[size]]"
  >
    {{ text }}
  </span>
</template>
