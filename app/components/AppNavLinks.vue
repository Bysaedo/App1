<script setup lang="ts">
/**
 * The nav link list, shared by the desktop sidebar and the mobile drawer so the
 * two cannot present different destinations or different active states.
 *
 * aria-current="page" is what actually communicates "you are here" to a screen
 * reader; the tint is the sighted equivalent, and neither is sufficient alone.
 */
withDefaults(defineProps<{ currentPath: string }>(), {})

const emit = defineEmits<{ navigate: [] }>()
</script>

<template>
  <nav class="flex flex-col gap-1">
    <NuxtLink
      v-for="item in NAV_ITEMS"
      :key="item.to"
      :to="item.to"
      :aria-current="isNavItemActive(currentPath, item.to) ? 'page' : undefined"
      class="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
      :class="
        isNavItemActive(currentPath, item.to)
          ? 'bg-harbor-50 text-harbor-600'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
      "
      @click="emit('navigate')"
    >
      <AppIcon :name="item.icon" class="size-5 shrink-0" />
      {{ item.label }}
    </NuxtLink>
  </nav>
</template>
