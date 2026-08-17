<script setup lang="ts">
import type { RowStatus } from '~/composables/useInventoryEditor'

/**
 * Whether a row's edit has landed.
 *
 * Batching means an edit can sit unsent for a second or two, so the row has to
 * say where it stands — otherwise the honest answer to "did that save?" is
 * "probably", which is not good enough for the numbers the ordering runs on.
 *
 * Each state carries a word as well as a colour and a shape, per the rule that
 * colour is never the only cue. The saved tick is the one exception to keeping
 * the screen sparse: it appears briefly and is the whole point of the exercise.
 */
const props = defineProps<{
  state: { status: RowStatus; message?: string } | null
}>()

const LABELS: Record<RowStatus, string> = {
  pending: 'Waiting to save',
  saving: 'Saving',
  saved: 'Saved',
  failed: 'Not saved'
}

const label = computed(() => (props.state ? LABELS[props.state.status] : ''))
</script>

<template>
  <span
    v-if="state"
    class="inline-flex items-center gap-1 text-xs whitespace-nowrap"
    :class="{
      'text-slate-500': state.status === 'pending' || state.status === 'saving',
      'text-success-700': state.status === 'saved',
      'text-danger-700': state.status === 'failed'
    }"
    :title="state.message ?? label"
    role="status"
  >
    <AppIcon
      v-if="state.status === 'saving'"
      name="loader-circle"
      class="size-3.5 animate-spin"
      aria-hidden="true"
    />
    <AppIcon
      v-else-if="state.status === 'saved'"
      name="check"
      class="size-3.5"
      aria-hidden="true"
    />
    <AppIcon
      v-else-if="state.status === 'failed'"
      name="circle-alert"
      class="size-3.5"
      aria-hidden="true"
    />
    <span v-else class="size-1.5 rounded-full bg-slate-400" aria-hidden="true"></span>

    <span class="sr-only md:not-sr-only">{{ label }}</span>
  </span>
</template>
