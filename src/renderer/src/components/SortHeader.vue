<script setup lang="ts">
/** A sortable column heading. The button makes it reachable from the keyboard. */
defineProps<{ state: 'none' | 'ascending' | 'descending'; right?: boolean }>()
defineEmits<{ sort: [] }>()
</script>

<template>
  <th :aria-sort="state" :class="{ 'text-right': right }">
    <button type="button" class="cursor-pointer whitespace-nowrap font-semibold select-none hover:text-primary" @click="$emit('sort')">
      <slot /><span class="inline-block w-3 text-center" aria-hidden="true">{{ state === 'none' ? '' : state === 'ascending' ? '↑' : '↓' }}</span>
    </button>
  </th>
</template>
