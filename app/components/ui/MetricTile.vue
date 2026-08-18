<script setup lang="ts">
import { NuxtLink } from '#components'
import type { BadgeStatus } from './Badge.vue'

/**
 * Dashboard tile: small muted label, large number.
 *
 * The number is the point, so it gets the visual weight and the label recedes.
 * Sentence case throughout — no all-caps tracking-wide label, per CLAUDE.md.
 *
 * `status` attaches a badge rather than recolouring the number: status colours
 * mean stock state, and a number tinted red would be reading as "out" when it
 * might just be a count that happens to be low.
 *
 * `tone` is the deliberate exception, and only holds where the number IS a
 * stock-state count — "items low" on the home screen. There the red is saying
 * exactly what CLAUDE.md reserves it for, and it is what makes "is this a
 * do-the-order day?" answerable from across the room. It stays paired with the
 * label, so colour is still never the only cue, and callers are expected to
 * drop back to the default at zero: nothing low is good news and should not be
 * painted as a problem.
 */
withDefaults(
  defineProps<{
    label: string
    value: string | number
    /** Secondary line under the number, e.g. "of 24 tracked". */
    hint?: string
    status?: BadgeStatus
    statusLabel?: string
    /** Only for numbers that are themselves a stock state — see above. */
    tone?: 'default' | 'danger'
    /** Anchor the whole tile to a destination. */
    to?: string
  }>(),
  { tone: 'default' }
)
</script>

<template>
  <component
    :is="to ? NuxtLink : 'div'"
    :to="to"
    class="block rounded-lg border border-slate-200 bg-white px-4 py-4 sm:px-5"
    :class="
      to &&
      'transition-colors hover:border-harbor-300 hover:bg-harbor-50 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:ring-offset-2 focus-visible:outline-none'
    "
  >
    <div class="flex items-start justify-between gap-3">
      <p class="text-sm text-slate-500">{{ label }}</p>
      <UiBadge v-if="status" :status="status" :label="statusLabel" size="sm" />
    </div>

    <p
      class="tabular-figures mt-2 text-3xl font-semibold"
      :class="tone === 'danger' ? 'text-danger-600' : 'text-slate-900'"
    >
      {{ value }}
    </p>

    <p v-if="hint" class="mt-1 text-sm text-slate-500">{{ hint }}</p>
  </component>
</template>
