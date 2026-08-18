<script setup lang="ts">
import type { RowStatus } from '~/composables/useInventoryEditor'

/**
 * Whether a row's edit has landed.
 *
 * Batching means an edit can sit unsent for a second or two, so the row has to
 * say where it stands — otherwise the honest answer to "did that save?" is
 * "probably", which is not good enough for the numbers the ordering runs on.
 *
 * This is the only place save state is reported. A banner above the table used
 * to summarise it too, but it appeared and disappeared as edits came and went,
 * pushing the whole list down each time — which reads as lag in the middle of a
 * shelf walk, precisely when the screen should be still. This sits in a cell
 * that is already laid out, so nothing moves.
 *
 * A failure therefore has to be recoverable from here as well: when a row has
 * not saved, the indicator becomes the retry control rather than sending her
 * looking for one elsewhere.
 *
 * Each state carries a word as well as a colour and a shape, per the rule that
 * colour is never the only cue.
 */
const props = defineProps<{
  state: { status: RowStatus; message?: string } | null
}>()

const emit = defineEmits<{ retry: [] }>()

const LABELS: Record<RowStatus, string> = {
  pending: 'Waiting to save',
  saving: 'Saving',
  saved: 'Saved',
  failed: 'Not saved'
}

const label = computed(() => (props.state ? LABELS[props.state.status] : ''))
const failed = computed(() => props.state?.status === 'failed')

/** Reserved width, so a row does not jog sideways as its state changes. */
const SHELL = 'inline-flex min-w-24 items-center justify-end gap-1 text-xs whitespace-nowrap'
</script>

<template>
  <span v-if="!state" :class="SHELL" aria-hidden="true"></span>

  <button
    v-else-if="failed"
    type="button"
    :class="SHELL"
    class="rounded text-danger-700 underline decoration-dotted hover:text-danger-800 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
    :title="
      state.message ? `${state.message} — click to try again` : 'Not saved — click to try again'
    "
    @click="emit('retry')"
  >
    <AppIcon name="circle-alert" class="size-3.5 shrink-0" aria-hidden="true" />
    <span>Not saved</span>
  </button>

  <span
    v-else
    :class="[
      SHELL,
      {
        'text-slate-500': state.status === 'pending' || state.status === 'saving',
        'text-success-700': state.status === 'saved'
      }
    ]"
    :title="state.message ?? label"
    role="status"
  >
    <AppIcon
      v-if="state.status === 'saving'"
      name="loader-circle"
      class="size-3.5 shrink-0 animate-spin"
      aria-hidden="true"
    />
    <AppIcon
      v-else-if="state.status === 'saved'"
      name="check"
      class="size-3.5 shrink-0"
      aria-hidden="true"
    />
    <span v-else class="size-1.5 shrink-0 rounded-full bg-slate-400" aria-hidden="true"></span>

    <span class="sr-only md:not-sr-only">{{ label }}</span>
  </span>
</template>
