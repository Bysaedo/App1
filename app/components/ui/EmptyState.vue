<script setup lang="ts">
import type { AppIconName } from '../AppIcon.vue'

/**
 * An empty state is an invitation, not a shrug.
 *
 * The action is the reason this component exists: a screen that says "no
 * products yet" and stops has told the user they are stuck. Saying "no products
 * yet" next to "Add your first product" tells them what the screen is for.
 *
 * The action is optional only because a filtered-to-nothing result genuinely has
 * no single next step — in that case pass a description that says how to clear
 * the filter instead.
 */
withDefaults(
  defineProps<{
    title: string
    description?: string
    icon?: AppIconName
    /** Renders the built-in primary action. For anything richer, use the #action slot. */
    actionLabel?: string
    actionTo?: string
    actionIcon?: AppIconName
  }>(),
  { icon: 'inbox' }
)

const emit = defineEmits<{ action: [] }>()

defineSlots<{
  /** Replaces the built-in action button entirely. */
  action?: () => unknown
}>()
</script>

<template>
  <div class="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
    <div
      class="mx-auto flex size-11 items-center justify-center rounded-full bg-slate-100 text-slate-500"
    >
      <AppIcon :name="icon" class="size-5" />
    </div>

    <h3 class="mt-4 text-base font-semibold text-slate-900">{{ title }}</h3>
    <p v-if="description" class="mx-auto mt-1 max-w-md text-sm text-slate-500">
      {{ description }}
    </p>

    <div v-if="$slots.action || actionLabel" class="mt-6">
      <slot name="action">
        <UiButton :to="actionTo" :icon="actionIcon" @click="emit('action')">
          {{ actionLabel }}
        </UiButton>
      </slot>
    </div>
  </div>
</template>
