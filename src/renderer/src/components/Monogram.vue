<script setup lang="ts">
import { computed } from 'vue'

/** A sender's initial. Drawn locally: no picture is ever looked up for an address. */
const props = defineProps<{ name: string; large?: boolean }>()
const initial = computed(() => /[\p{L}\p{N}]/u.exec(props.name)?.[0].toUpperCase() ?? '?')
</script>

<template>
  <span class="monogram" :class="large ? 'size-9 text-sm' : 'size-5 text-[10px]'" aria-hidden="true">{{ initial }}</span>
</template>
