<script setup lang="ts">
/**
 * Mobile top bar plus slide-out navigation drawer.
 *
 * Built on the native <dialog> element opened with showModal(), which is doing
 * real work here: it traps focus inside the drawer, closes on Escape, and makes
 * the page behind it inert — three things a hand-rolled overlay div has to
 * reimplement and usually gets subtly wrong. Backdrop click is the one piece
 * <dialog> does not provide, so it is added below.
 *
 * Desktop-first means this is the secondary layout: quick look-ups on a phone,
 * per CLAUDE.md, not the surface where the weekly count happens.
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

const drawer = useTemplateRef<HTMLDialogElement>('drawer')
const open = ref(false)
const route = useRoute()

watch(open, (isOpen) => {
  const el = drawer.value
  if (!el) return
  if (isOpen && !el.open) el.showModal()
  else if (!isOpen && el.open) el.close()
})

// Navigating away should not leave the drawer covering the destination.
watch(
  () => route.fullPath,
  () => {
    open.value = false
  }
)

/**
 * Clicks on a modal <dialog>'s backdrop are reported with the dialog itself as
 * the target, since the backdrop is a pseudo-element rather than a node.
 */
function onDialogClick(event: MouseEvent) {
  if (event.target === drawer.value) open.value = false
}
</script>

<template>
  <div class="md:hidden">
    <header class="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
      <span class="text-lg font-semibold text-harbor-600">KitchenOps</span>
      <button
        type="button"
        class="rounded-md p-2 text-slate-600 transition-colors hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
        aria-label="Open navigation"
        @click="open = true"
      >
        <AppIcon name="menu" class="size-6" />
      </button>
    </header>

    <dialog
      ref="drawer"
      aria-label="Navigation"
      class="m-0 h-dvh max-h-dvh w-72 max-w-[85vw] bg-white p-0 text-slate-900 backdrop:bg-slate-900/40"
      @close="open = false"
      @click="onDialogClick"
    >
      <div class="flex h-full flex-col">
        <div class="flex h-16 items-center justify-between px-4">
          <span class="text-lg font-semibold text-harbor-600">KitchenOps</span>
          <button
            type="button"
            class="rounded-md p-2 text-slate-600 transition-colors hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
            aria-label="Close navigation"
            @click="open = false"
          >
            <AppIcon name="x" class="size-6" />
          </button>
        </div>

        <div class="flex-1 overflow-y-auto px-3">
          <AppNavLinks :current-path="currentPath" @navigate="open = false" />
        </div>

        <div class="border-t border-slate-200 px-3 py-3">
          <p v-if="orgName" class="truncate px-3 text-sm font-medium text-slate-600">
            {{ orgName }}
          </p>
          <p v-if="userEmail" class="truncate px-3 text-xs text-slate-500">{{ userEmail }}</p>
          <button
            type="button"
            :disabled="signingOut"
            class="mt-2 flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none disabled:opacity-60"
            @click="emit('signOut')"
          >
            <AppIcon name="log-out" class="size-5 shrink-0" />
            {{ signingOut ? 'Signing out…' : 'Sign out' }}
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>
