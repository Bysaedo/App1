<script setup lang="ts">
/**
 * Shell-less layout for pages reachable while signed out.
 * No sidebar or nav — there is nothing to navigate to yet.
 */
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center bg-slate-100 px-4 py-12">
    <slot />
  </div>
</template>
