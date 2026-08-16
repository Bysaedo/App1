<script setup lang="ts">
/**
 * Layout for the dev-only component showcase.
 *
 * Renders the real AppSidebar / AppMobileNav from fabricated values, so the
 * shell itself can be reviewed alongside the components without a session, a
 * database, or an organization. Sign out is inert here by design — there is no
 * session to end.
 */
const route = useRoute()
</script>

<template>
  <div class="min-h-dvh bg-slate-100 text-slate-900">
    <AppMobileNav
      :current-path="route.path"
      org-name="Pine Hollow"
      user-email="manager@pinehollow.example"
    />

    <div class="flex">
      <AppSidebar
        :current-path="route.path"
        org-name="Pine Hollow"
        user-email="manager@pinehollow.example"
      />

      <main class="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        <slot />
      </main>
    </div>
  </div>
</template>
