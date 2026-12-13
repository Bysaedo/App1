<script setup lang="ts">
/**
 * Tells a guest that nothing here is real. Teal rather than a status colour:
 * amber and blue mean "low" and "on order" in this app, and only that.
 */
</script>

<template>
  <div
    role="status"
    class="flex items-center gap-2 rounded-md bg-teal-50 px-4 py-2.5 text-sm text-teal-700"
  >
    <AppIcon name="info" class="size-4 shrink-0" />
    <p>You're exploring a demo with sample data</p>
  </div>
</template>
