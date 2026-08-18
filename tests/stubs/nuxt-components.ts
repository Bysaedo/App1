import { defineComponent, h } from 'vue'

/**
 * Stands in for Nuxt's `#components` virtual module under Vitest.
 *
 * Components that render as either a link or a plain element import NuxtLink
 * directly — resolveComponent() fails when it is evaluated lazily inside a
 * computed, which is a bug this codebase has already had once. That direct
 * import is unresolvable outside a Nuxt build, so the component tier supplies
 * an anchor that behaves the same way for the purposes of a mounted assertion.
 */
export const NuxtLink = defineComponent({
  name: 'NuxtLink',
  props: { to: { type: String, default: '' } },
  setup:
    (props, { slots }) =>
    () =>
      h('a', { href: props.to }, slots.default?.())
})
