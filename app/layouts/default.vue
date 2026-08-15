<script setup lang="ts">
/**
 * App shell: left sidebar nav + main content area.
 * Desktop-first (fixed sidebar); collapses to a top bar with a toggle on mobile.
 * Static placeholder nav for Layer 0 — no auth/active-route highlighting logic yet
 * beyond what NuxtLink gives us for free.
 */
const navItems = [
  { label: 'Home', to: '/', icon: 'house' },
  { label: 'Inventory', to: '/inventory', icon: 'package' },
  { label: 'Orders', to: '/orders', icon: 'clipboard-list' },
  { label: 'Receive', to: '/receive', icon: 'truck' },
  { label: 'Suppliers', to: '/suppliers', icon: 'users' }
] as const

const mobileNavOpen = ref(false)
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
        <div class="border-t border-slate-200 px-6 py-4 text-xs text-slate-400">
          Pine Hollow &middot; v1
        </div>
      </aside>

      <!-- Main content -->
      <main class="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        <slot />
      </main>
    </div>
  </div>
</template>
