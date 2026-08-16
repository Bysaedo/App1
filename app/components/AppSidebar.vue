<script setup lang="ts">
/**
 * Desktop sidebar: brand, the five destinations, then org identity and sign out
 * pinned to the bottom.
 *
 * Entirely prop-driven — it reads no composables. That is what lets the showcase
 * layout render the real sidebar with fabricated values, so the shell can be
 * reviewed without a session or a database.
 */
withDefaults(
  defineProps<{
    currentPath: string
    orgName?: string | null
    userEmail?: string | null
    signingOut?: boolean
  }>(),
  {}
)

const emit = defineEmits<{ signOut: [] }>()
</script>

<template>
  <aside
    class="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex"
  >
    <div class="flex h-16 items-center px-6">
      <span class="text-lg font-semibold text-harbor-600">KitchenOps</span>
    </div>

    <div class="flex-1 overflow-y-auto px-3">
      <AppNavLinks :current-path="currentPath" />
    </div>

    <div class="border-t border-slate-200 px-3 py-3">
      <p v-if="orgName" class="truncate px-3 text-sm font-medium text-slate-600">
        {{ orgName }}
      </p>
      <p v-if="userEmail" class="truncate px-3 text-xs text-slate-500">{{ userEmail }}</p>

      <button
        type="button"
        :disabled="signingOut"
        class="mt-2 flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none disabled:opacity-60"
        @click="emit('signOut')"
      >
        <AppIcon name="log-out" class="size-5 shrink-0" />
        {{ signingOut ? 'Signing out…' : 'Sign out' }}
      </button>
    </div>
  </aside>
</template>
