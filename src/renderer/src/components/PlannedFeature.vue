<script setup lang="ts">
/** Compact note for a section that is planned but not built. */
defineProps<{ summary: string; features: string[] }>()
</script>

<template>
  <div class="p-4">
    <div class="max-w-2xl rounded-box border border-base-300 p-4 text-sm">
      <div class="mb-1 font-semibold">Not available yet</div>
      <p class="mb-2">{{ summary }}</p>
      <ul class="list-inside list-disc text-base-content/70">
        <li v-for="f in features" :key="f">{{ f }}</li>
      </ul>
      <slot />
    </div>
  </div>
</template>
