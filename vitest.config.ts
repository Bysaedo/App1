import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

/**
 * Two tiers of test, deliberately separated:
 *
 *   tests/unit — pure functions, no I/O. These cover the maths CLAUDE.md calls
 *     non-negotiable (order quantities, unit conversion). They run in
 *     milliseconds and need nothing installed, so there is no excuse to skip them.
 *
 *   tests/db — run against the local Supabase stack. These cover the RPCs,
 *     transactional atomicity and RLS, none of which can be honestly tested
 *     against a mock: a fake client would happily "prove" a rollback that the
 *     real database never performs.
 *
 * `npm run test:unit` runs only the first tier, for when Docker isn't up.
 */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // DB tests share a Postgres instance; running files in parallel would let
    // them interleave writes. Each file also has a real setup cost, so a
    // single worker is both safer and barely slower here.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000
  },
  resolve: {
    alias: {
      '~~': fileURLToPath(new URL('./', import.meta.url)),
      '~': fileURLToPath(new URL('./app', import.meta.url))
    }
  }
})
