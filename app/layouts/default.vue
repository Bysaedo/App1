<script setup lang="ts">
/**
 * The signed-in app shell.
 *
 * Structure lives in AppSidebar / AppMobileNav; this layout supplies the real
 * data and owns the organization gate. Keeping the chrome prop-driven is what
 * lets /_ui render the same shell from fabricated values.
 *
 * The non-ready organization states are handled in the content area only.
 * The sidebar — and with it sign out — stays rendered in every one of them, so a
 * user who lands in "no organization" is never trapped in a shell with no exit.
 */
const route = useRoute()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const session = useSupabaseSession()
const guest = useGuest()
const redirectInfo = useSupabaseCookieRedirect()
const userId = useSignedInUserId()
const sessionEnded = useSessionEnded()
const signOutNotice = useSignOutNotice()
const {
  organization,
  organizationId,
  state: orgState,
  refresh: refreshOrganization
} = useOrganization()

// Keyed off the organization, not the email: a guest can change the guest
// login's address, and the banner should survive that.
const isDemo = computed(() => isDemoOrganization(organizationId.value))

// While a lookup runs, `organization` is still the previous answer, which after
// an account switch is someone else's. Nothing names it until it is confirmed.
const orgReady = computed(() => orgState.value === 'ready')
const orgName = computed(() => (orgReady.value ? organization.value?.name : undefined))

// The same for the email: after a switch the old user stays until the new one
// has been checked, which can take longer than finding the organization.
const userEmail = computed(() => (user.value?.sub === userId.value ? user.value?.email : undefined))

/**
 * Whether a session is the guest's. The organization decides when it is known
 * and was looked up for this session's user. Otherwise the email has to do:
 * taking a guest for a real account would sign out every other guest.
 */
function isGuestSession(current: typeof session.value): boolean {
  const claims = accessTokenClaims(current?.access_token)
  const sameUser = !claims || claims.sub === userId.value
  if (orgReady.value && sameUser) return isDemo.value
  const email = claims?.email ?? user.value?.email
  return isGuestEmail(email, guest.credentials)
}

const signingOut = ref(false)

// The session ended without anyone pressing sign out here: it expired, or they
// signed out in another tab. Losing only the user is not this; see
// useSignedInUserId.
watch(
  session,
  (current, previous) => {
    if (current || signingOut.value) return
    // Signed out on purpose in another tab: nothing to explain or come back to.
    if (previous && !signOutNotice.wasAnnounced(previous.access_token)) {
      sessionEnded.value = true
      // Signing in again returns here. Not for a guest: they always start at
      // home, and the next person to sign in may have another account.
      if (!isGuestSession(previous)) redirectInfo.path.value = route.fullPath
    }
    void navigateTo('/login')
  },
  { immediate: true }
)

async function signOut() {
  signingOut.value = true
  try {
    // Read afresh: signing out ends the stored session, and this tab may not have
    // noticed yet that it now belongs to another account.
    const { data } = await supabase.auth.getSession()
    const current = data.session ?? session.value
    signOutNotice.announce(current?.access_token)
    // A real account signs out everywhere. All guests share one user, so for them
    // that would sign out every other guest; they end only this session.
    await supabase.auth.signOut({ scope: isGuestSession(current) ? 'local' : 'global' })
    await navigateTo('/login')
  } finally {
    signingOut.value = false
  }
}
</script>

<template>
  <div class="min-h-dvh bg-slate-100 text-slate-900">
    <AppMobileNav
      :current-path="route.path"
      :org-name="orgName"
      :user-email="userEmail"
      :signing-out="signingOut"
      @sign-out="signOut"
    />

    <div class="flex">
      <AppSidebar
        :current-path="route.path"
        :org-name="orgName"
        :user-email="userEmail"
        :signing-out="signingOut"
        @sign-out="signOut"
      />

      <main class="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        <GuestBanner v-if="orgReady && isDemo" class="mb-6" />

        <!-- Resolving. Usually invisible: the lookup runs during SSR, so the
             page normally arrives already resolved. -->
        <div v-if="orgState === 'loading'" class="max-w-3xl animate-pulse space-y-3">
          <div class="h-7 w-40 rounded bg-slate-200"></div>
          <div class="h-24 rounded-lg bg-slate-200"></div>
        </div>

        <!-- The lookup failed. Distinct from "no organization": offer a retry
             rather than implying the account is unconfigured. -->
        <div
          v-else-if="orgState === 'error'"
          class="max-w-xl rounded-lg border border-danger-200 bg-danger-50 p-6"
        >
          <div class="flex items-start gap-3">
            <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
            <div>
              <h1 class="text-base font-semibold text-danger-700">Couldn't load your workspace</h1>
              <p class="mt-1 text-sm text-danger-700">
                We couldn't reach the database to find your organization. This is usually a
                connection problem.
              </p>
              <UiButton class="mt-4" icon="refresh-cw" @click="refreshOrganization()">
                Try again
              </UiButton>
            </div>
          </div>
        </div>

        <!-- Signed in, but a member of no organization. A real state, not an
             error, and not a reason to send them back to the login page. -->
        <div
          v-else-if="orgState === 'none'"
          class="max-w-xl rounded-lg border border-slate-200 bg-white p-6"
        >
          <div class="flex items-start gap-3">
            <AppIcon name="building-2" class="mt-0.5 size-5 shrink-0 text-slate-400" />
            <div>
              <h1 class="text-base font-semibold text-slate-900">No organization yet</h1>
              <p class="mt-1 text-sm text-slate-600">
                You're signed in{{ userEmail ? ` as ${userEmail}` : '' }}, but this account isn't
                linked to an organization yet — so there's no inventory to show.
              </p>
              <p class="mt-2 text-sm text-slate-500">
                Once a membership is added for this account, your inventory will appear here.
              </p>
            </div>
          </div>
        </div>

        <slot v-else-if="orgReady" />
      </main>
    </div>
  </div>
</template>
