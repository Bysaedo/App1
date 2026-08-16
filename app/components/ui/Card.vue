<script setup lang="ts">
/**
 * Surface container. The default background of the app is the page tint
 * (slate-100); a card is the white surface that sits on it.
 *
 * The border is slate-200 — a divider, not a control boundary, so the light
 * hairline is deliberate and does not fall under WCAG 1.4.11.
 */
withDefaults(
  defineProps<{
    title?: string
    description?: string
    /** Turn off internal padding when the body is a table or other edge-to-edge content. */
    flush?: boolean
  }>(),
  { flush: false }
)

defineSlots<{
  default: () => unknown
  /** Header-right area, typically a button. */
  actions?: () => unknown
  footer?: () => unknown
}>()
</script>

<template>
  <section class="overflow-hidden rounded-lg border border-slate-200 bg-white">
    <header
      v-if="title || $slots.actions"
      class="flex items-start justify-between gap-4 px-4 py-4 sm:px-6"
      :class="$slots.default && 'border-b border-slate-200'"
    >
      <div v-if="title" class="min-w-0">
        <h2 class="text-base font-semibold text-slate-900">{{ title }}</h2>
        <p v-if="description" class="mt-0.5 text-sm text-slate-500">{{ description }}</p>
      </div>
      <div v-if="$slots.actions" class="shrink-0">
        <slot name="actions" />
      </div>
    </header>

    <div :class="flush ? '' : 'px-4 py-4 sm:px-6'">
      <slot />
    </div>

    <footer v-if="$slots.footer" class="border-t border-slate-200 bg-slate-100 px-4 py-3 sm:px-6">
      <slot name="footer" />
    </footer>
  </section>
</template>
