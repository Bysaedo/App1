<script setup lang="ts">
import { describeWhen, type ActivityEvent, type ActivityKind } from '~/utils/activity'
import type { AppIconName } from './AppIcon.vue'

/**
 * What has happened lately, as a short list of sentences.
 *
 * This is the memory the paper count sheets never had: the answer to "did that
 * Greco order ever turn up?" without walking to the cellar. It is deliberately
 * not a table — a table invites sorting and filtering and column headings, and
 * this is meant to be read once at a glance and then left alone.
 *
 * The icon repeats what the sentence already says. That is on purpose: it makes
 * the kinds of event distinguishable while scanning, and it is never the only
 * carrier of meaning, so nothing is lost if it goes unread.
 */
const props = defineProps<{ events: readonly ActivityEvent[] }>()

const ICONS: Record<ActivityKind, AppIconName> = {
  received: 'truck',
  placed: 'clipboard-list',
  counted: 'check',
  adjusted: 'pencil',
  used: 'package'
}

const lines = computed(() =>
  props.events.map((event) => ({
    ...event,
    icon: ICONS[event.kind],
    when: describeWhen(event.at)
  }))
)
</script>

<template>
  <ul class="divide-y divide-slate-200">
    <li
      v-for="line in lines"
      :key="line.id"
      class="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
    >
      <span
        class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500"
      >
        <AppIcon :name="line.icon" class="size-3.5" aria-hidden="true" />
      </span>

      <p class="min-w-0 text-sm text-slate-600">
        <span class="font-medium text-slate-900">{{ line.title }}</span>
        <template v-if="line.detail"> · {{ line.detail }}</template>
        · {{ line.when }}
      </p>
    </li>
  </ul>
</template>
