import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

/**
 * Three tiers of test, deliberately separated:
 *
 *   tests/unit      — pure functions, no I/O. The maths CLAUDE.md calls
 *     non-negotiable (order quantities, unit conversion, edit batching).
 *
 *   tests/component — real components mounted in a DOM. These exist because
 *     unit tests kept agreeing with the code's assumptions instead of checking
 *     them: an inline edit crashed on every keystroke for three slices while
 *     every parser test passed, because the tests fed it the strings it was
 *     written for rather than the numbers Vue's v-model actually produces.
 *     Mounting the component is what puts the framework in the loop.
 *
 *   tests/db        — against the local Supabase stack. RPCs, atomicity, RLS,
 *     none of which can be honestly tested against a mock.
 *
 * Components run under happy-dom; everything else stays in node, since a DOM
 * costs startup time the other two tiers have no use for.
 */
export default defineConfig({
  plugins: [vue()],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // DB tests share one Postgres instance; running files in parallel would let
    // them interleave writes.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000
  },
  resolve: {
    alias: {
      '~~': fileURLToPath(new URL('./', import.meta.url)),
      '~': fileURLToPath(new URL('./app', import.meta.url)),
      // Nuxt's virtual module, which only exists inside a Nuxt build. Components
      // that import NuxtLink from it are otherwise unmountable here.
      '#components': fileURLToPath(new URL('./tests/stubs/nuxt-components.ts', import.meta.url))
    }
  }
})
