<script setup lang="ts">
import type { AuthError } from '@supabase/supabase-js'

definePageMeta({
  layout: 'auth',
  middleware: 'redirect-if-authenticated'
})

useHead({ title: 'Sign in · KitchenOps' })

const supabase = useSupabaseClient()
const redirectInfo = useSupabaseCookieRedirect()
const guest = useGuest()

// Read once and cleared, so a later visit to this page doesn't repeat it.
const endedFlag = useSessionEnded()
const sessionEnded = endedFlag.value
endedFlag.value = false

const email = ref('')
const password = ref('')
const pending = ref(false)
const guestPending = ref(false)
const errorMessage = ref<string | null>(null)

function isRateLimited(err: AuthError): boolean {
  return (
    err.status === 429 ||
    err.code === 'over_request_rate_limit' ||
    /rate limit/i.test(err.message ?? '')
  )
}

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
  if (isRateLimited(err)) {
    return 'Too many sign-in attempts. Wait a minute, then try again.'
  }
  return message || 'Could not sign in. Please try again.'
}

/**
 * A visitor never typed the guest's login, so "check your password" or "open
 * the Supabase dashboard" would be advice they cannot act on. Usually it means
 * another visitor changed the login, which `npm run demo:reset` puts back.
 */
function guestAuthError(err: AuthError): string {
  if (isRateLimited(err)) return friendlyAuthError(err)
  return 'The demo is unavailable right now. Please try again later.'
}

async function signInWith(
  credentials: { email: string; password: string },
  describeError: (err: AuthError) => string,
  destination: (intended: string | null) => string
) {
  pending.value = true
  errorMessage.value = null

  try {
    const { error } = await supabase.auth.signInWithPassword(credentials)

    if (error) {
      errorMessage.value = describeError(error)
      return
    }

    // Where the redirect middleware interrupted someone, if it did. Reading the
    // cookie clears it.
    await navigateTo(destination(internalPath(redirectInfo.pluck())))
  } catch {
    // Thrown rather than returned: network down, DNS failure, bad SUPABASE_URL.
    errorMessage.value = 'Could not reach the server. Check your connection and try again.'
  } finally {
    pending.value = false
  }
}

function signIn() {
  return signInWith(
    { email: email.value.trim(), password: password.value },
    friendlyAuthError,
    (intended) => intended || '/'
  )
}

async function signInAsGuest() {
  if (!guest.credentials) return
  guestPending.value = true
  // Always home: the saved page may belong to another account on this browser.
  await signInWith(guest.credentials, guestAuthError, () => '/')
  guestPending.value = false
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

      <p
        v-if="sessionEnded"
        role="status"
        class="mt-4 rounded-md bg-teal-50 px-3 py-2 text-sm text-teal-700"
      >
        Your session ended. Sign in again to continue.
      </p>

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
            class="mt-1 block w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-harbor-500 focus:ring-2 focus:ring-harbor-500/30 focus:outline-none disabled:bg-slate-100"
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
            class="mt-1 block w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-sm text-slate-900 focus:border-harbor-500 focus:ring-2 focus:ring-harbor-500/30 focus:outline-none disabled:bg-slate-100"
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
          {{ pending && !guestPending ? 'Signing in…' : 'Sign in' }}
        </button>
      </form>

      <div v-if="guest.enabled">
        <div class="my-4 flex items-center gap-3 text-sm text-slate-500">
          <span class="h-px flex-1 bg-slate-200" aria-hidden="true" />
          or
          <span class="h-px flex-1 bg-slate-200" aria-hidden="true" />
        </div>
        <UiButton
          variant="outline"
          block
          :disabled="pending"
          :loading="guestPending"
          @click="signInAsGuest"
        >
          Continue as guest
        </UiButton>
      </div>
    </div>
  </div>
</template>
