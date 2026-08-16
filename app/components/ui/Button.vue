<script setup lang="ts">
import { NuxtLink } from '#components'
import type { AppIconName } from '../AppIcon.vue'

/**
 * The one button in the system. Variants map to intent, not to decoration:
 * one primary action per screen (CLAUDE.md), everything else secondary,
 * outline or ghost.
 *
 * Colour choices here are constrained by WCAG AA, not taste — see the contrast
 * notes in assets/css/main.css. In particular secondary is teal-600 rather than
 * the teal-500 brand base, because white on teal-500 is 4.16:1 and body text
 * needs 4.5:1.
 */
type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
type Size = 'sm' | 'md' | 'lg'

const props = withDefaults(
  defineProps<{
    variant?: Variant
    size?: Size
    type?: 'button' | 'submit' | 'reset'
    disabled?: boolean
    loading?: boolean
    /** Full width — used in narrow columns and on mobile. */
    block?: boolean
    icon?: AppIconName
    /** Render as a link instead of a button. Ignored while disabled or loading. */
    to?: string
  }>(),
  { variant: 'primary', size: 'md', type: 'button' }
)

/**
 * Full class strings, never interpolated. Tailwind scans source text for class
 * names, so a constructed `bg-${variant}-500` would simply never be generated.
 */
const VARIANT: Record<Variant, string> = {
  primary:
    'bg-harbor-500 text-white hover:bg-harbor-600 active:bg-harbor-700 focus-visible:ring-harbor-500',
  secondary:
    'bg-teal-600 text-white hover:bg-teal-700 active:bg-teal-800 focus-visible:ring-teal-600',
  outline:
    'border border-harbor-500 bg-white text-harbor-600 hover:bg-harbor-50 active:bg-harbor-100 focus-visible:ring-harbor-500',
  ghost: 'text-harbor-600 hover:bg-harbor-50 active:bg-harbor-100 focus-visible:ring-harbor-500',
  destructive:
    'bg-danger-500 text-white hover:bg-danger-600 active:bg-danger-700 focus-visible:ring-danger-500'
}

const SIZE: Record<Size, string> = {
  sm: 'h-8 gap-1.5 px-3 text-sm',
  md: 'h-10 gap-2 px-4 text-sm',
  lg: 'h-11 gap-2 px-5 text-base'
}

const ICON_SIZE: Record<Size, string> = {
  sm: 'size-4',
  md: 'size-4',
  lg: 'size-5'
}

const inert = computed(() => props.disabled || props.loading)

// A disabled link is not a thing the platform supports, so anything inert
// renders as a real <button> that can carry the disabled attribute.
//
// NuxtLink is imported from #components rather than resolved by name: a
// resolveComponent() call evaluated lazily inside a computed runs outside the
// component instance context and fails to resolve.
const tag = computed(() => (props.to && !inert.value ? NuxtLink : 'button'))
</script>

<template>
  <component
    :is="tag"
    :to="to && !inert ? to : undefined"
    :type="tag === 'button' ? type : undefined"
    :disabled="tag === 'button' ? inert : undefined"
    :aria-busy="loading || undefined"
    :aria-disabled="tag !== 'button' && inert ? 'true' : undefined"
    class="inline-flex items-center justify-center rounded-md font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
    :class="[VARIANT[variant], SIZE[size], block && 'w-full']"
  >
    <AppIcon
      v-if="loading"
      name="loader-circle"
      class="animate-spin"
      :class="ICON_SIZE[size]"
      data-testid="button-spinner"
    />
    <AppIcon v-else-if="icon" :name="icon" :class="ICON_SIZE[size]" />
    <slot />
  </component>
</template>
