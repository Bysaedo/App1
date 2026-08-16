<script setup lang="ts">
import type { AuthError } from '@supabase/supabase-js'

definePageMeta({
  layout: 'auth',
  middleware: 'redirect-if-authenticated'
})

useHead({ title: 'Sign in · KitchenOps' })

const supabase = useSupabaseClient()
const redirectInfo = useSupabaseCookieRedirect()

const email = ref('')
const password = ref('')
const pending = ref(false)
const errorMessage = ref<string | null>(null)

/**
 * Supabase returns machine codes plus terse English messages. A few of these
 * are worth translating, because the raw wording actively misleads:
 * "Email not confirmed" looks identical to a wrong password from the user's
 * side, and would send you off resetting a password that was always correct.
 */
function friendlyAuthError(err: AuthError): string {
  const code = err.code ?? ''
  const message = err.message ?? ''

  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return "That email and password don't match an account. Check both and try again."
  }
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'This account has not been confirmed yet. Open it in the Supabase dashboard and confirm the email address.'
  }
  if (err.status === 429 || code === 'over_request_rate_limit' || /rate limit/i.test(message)) {
    return 'Too many sign-in attempts. Wait a minute, then try again.'
  }
  return message || 'Could not sign in. Please try again.'
}

async function signIn() {
  pending.value = true
  errorMessage.value = null

  try {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value
    })

    if (error) {
      errorMessage.value = friendlyAuthError(error)
      return
    }

    // Return the user to wherever the redirect middleware interrupted them,
    // falling back to home. Reading the cookie clears it.
    const intended = redirectInfo.pluck()
    await navigateTo(intended || '/')
  } catch {
    // Thrown rather than returned: network down, DNS failure, bad SUPABASE_URL.
    errorMessage.value = 'Could not reach the server. Check your connection and try again.'
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="w-full max-w-sm">
    <div class="mb-8 text-center">
      <span class="text-2xl font-semibold text-harbor-600">KitchenOps</span>
    </div>

    <div class="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h1 class="text-lg font-semibold text-slate-900">Sign in</h1>
      <p class="mt-1 text-sm text-slate-500">Enter your details to reach your inventory.</p>

      <form class="mt-6 space-y-4" novalidate @submit.prevent="signIn">
        <div>
          <label for="email" class="block text-sm font-medium text-slate-600">Email</label>
          <input
            id="email"
            v-model="email"
            type="email"
            name="email"
            autocomplete="email"
            required
            :disabled="pending"
            class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-harbor-500 focus:ring-2 focus:ring-harbor-500/30 focus:outline-none disabled:bg-slate-100"
            placeholder="you@venue.com"
          />
        </div>

        <div>
          <label for="password" class="block text-sm font-medium text-slate-600">Password</label>
          <input
            id="password"
            v-model="password"
            type="password"
            name="password"
            autocomplete="current-password"
            required
            :disabled="pending"
            class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-harbor-500 focus:ring-2 focus:ring-harbor-500/30 focus:outline-none disabled:bg-slate-100"
          />
        </div>

        <!-- role="alert" so screen readers announce the failure without a refocus. -->
        <p
          v-if="errorMessage"
          role="alert"
          class="rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700"
        >
          {{ errorMessage }}
        </p>

        <button
          type="submit"
          :disabled="pending"
          class="w-full rounded-md bg-harbor-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-harbor-600 focus:ring-2 focus:ring-harbor-500/40 focus:ring-offset-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        >
          {{ pending ? 'Signing in…' : 'Sign in' }}
        </button>
      </form>
    </div>
  </div>
</template>
