<script setup lang="ts">
/**
 * App shell: left sidebar nav + main content area.
 * Desktop-first (fixed sidebar); collapses to a top bar with a toggle on mobile.
 *
 * Every page behind this layout needs a resolved organization, so the shell
 * resolves it once here rather than each page repeating the check. The four
 * organization states are handled in the content area only — the sidebar,
 * including sign out, stays rendered in all of them. A user who lands in the
 * "no organization" state must never be trapped in a shell with no way out.
 */
const navItems = [
  { label: 'Home', to: '/', icon: 'house' },
  { label: 'Inventory', to: '/inventory', icon: 'package' },
  { label: 'Orders', to: '/orders', icon: 'clipboard-list' },
  { label: 'Receive', to: '/receive', icon: 'truck' },
  { label: 'Suppliers', to: '/suppliers', icon: 'users' }
] as const

const mobileNavOpen = ref(false)

const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { organization, state: orgState, refresh: refreshOrganization } = useOrganization()

const signingOut = ref(false)

async function signOut() {
  signingOut.value = true
  try {
    await supabase.auth.signOut()
    // Explicit navigation rather than leaving it to the global middleware, so
    // the transition happens immediately instead of on the next route change.
    await navigateTo('/login')
  } finally {
    signingOut.value = false
  }
}
</script>

<template>
  <div class="min-h-screen bg-slate-100 text-slate-900">
    <!-- Mobile top bar -->
    <header
      class="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden"
    >
      <span class="text-lg font-semibold text-harbor-600">KitchenOps</span>
      <button
        type="button"
        class="rounded-md p-2 text-slate-600 hover:bg-slate-100"
        :aria-expanded="mobileNavOpen"
        aria-controls="mobile-nav"
        aria-label="Toggle navigation"
        @click="mobileNavOpen = !mobileNavOpen"
      >
        <AppIcon :name="mobileNavOpen ? 'x' : 'menu'" class="size-6" />
      </button>
    </header>

    <!-- Mobile nav drawer -->
    <nav
      v-if="mobileNavOpen"
      id="mobile-nav"
      class="border-b border-slate-200 bg-white px-2 py-2 md:hidden"
    >
      <NuxtLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:bg-harbor-50 hover:text-harbor-600"
        active-class="bg-harbor-50 text-harbor-600"
        @click="mobileNavOpen = false"
      >
        <AppIcon :name="item.icon" class="size-5" />
        {{ item.label }}
      </NuxtLink>

      <div class="mt-2 border-t border-slate-200 pt-2">
        <p class="truncate px-3 py-1 text-xs text-slate-400">{{ user?.email }}</p>
        <button
          type="button"
          :disabled="signingOut"
          class="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-60"
          @click="signOut"
        >
          <AppIcon name="log-out" class="size-5" />
          {{ signingOut ? 'Signing out…' : 'Sign out' }}
        </button>
      </div>
    </nav>

    <div class="flex">
      <!-- Desktop sidebar -->
      <aside
        class="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex"
      >
        <div class="flex h-16 items-center px-6">
          <span class="text-lg font-semibold text-harbor-600">KitchenOps</span>
        </div>

        <nav class="flex flex-1 flex-col gap-1 px-3">
          <NuxtLink
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            class="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-harbor-50 hover:text-harbor-600"
            active-class="bg-harbor-50 text-harbor-600"
          >
            <AppIcon :name="item.icon" class="size-5" />
            {{ item.label }}
          </NuxtLink>
        </nav>

        <div class="border-t border-slate-200 px-3 py-3">
          <p v-if="organization" class="truncate px-3 text-sm font-medium text-slate-600">
            {{ organization.name }}
          </p>
          <p class="truncate px-3 text-xs text-slate-400">{{ user?.email }}</p>
          <button
            type="button"
            :disabled="signingOut"
            class="mt-2 flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-60"
            @click="signOut"
          >
            <AppIcon name="log-out" class="size-5" />
            {{ signingOut ? 'Signing out…' : 'Sign out' }}
          </button>
        </div>
      </aside>

      <!-- Main content -->
      <main class="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        <!-- Resolving the organization. Usually invisible: the lookup runs
             during SSR, so the page normally arrives already resolved. -->
        <div v-if="orgState === 'loading'" class="max-w-3xl animate-pulse space-y-3">
          <div class="h-7 w-40 rounded bg-slate-200"></div>
          <div class="h-24 rounded-lg bg-slate-200"></div>
        </div>

        <!-- The lookup itself failed. Distinct from "no organization": offer a
             retry rather than implying the account is unconfigured. -->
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
              <button
                type="button"
                class="mt-4 inline-flex items-center gap-2 rounded-md bg-harbor-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-harbor-600 focus:ring-2 focus:ring-harbor-500/40 focus:ring-offset-2 focus:outline-none"
                @click="refreshOrganization()"
              >
                <AppIcon name="refresh-cw" class="size-4" />
                Try again
              </button>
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
                You're signed in as {{ user?.email }}, but this account isn't linked to an
                organization yet — so there's no inventory to show.
              </p>
              <p class="mt-2 text-sm text-slate-500">
                Once a membership is added for this account, your inventory will appear here.
              </p>
            </div>
          </div>
        </div>

        <slot v-else />
      </main>
    </div>
  </div>
</template>
