<script setup lang="ts">
import { PAGE_SIZES, type PageSize } from '@shared/domain'
import { useAppStore } from '../stores/app'
import { formatCount } from '../utils/format'

defineProps<{ what: string; total: number; firstRow: number; lastRow: number; page: number; pageCount: number }>()
defineEmits<{ go: [page: number] }>()
const app = useAppStore()
</script>

<template>
  <div class="flex items-center gap-3 border-t border-base-300 px-4 py-1.5 text-sm">
    <span class="tabular-nums"><b>{{ formatCount(total) }}</b> {{ what }}{{ total === 1 ? '' : 's' }}</span>
    <div class="flex-1" />
    <select
      class="select select-xs w-28"
      aria-label="Rows per page"
      :value="app.messagesPerPage"
      @change="app.update({ messagesPerPage: Number(($event.target as HTMLSelectElement).value) as PageSize })"
    >
      <option v-for="n in PAGE_SIZES" :key="n" :value="n">{{ n }} per page</option>
    </select>
    <span class="tabular-nums text-base-content/70">{{ formatCount(firstRow) }}–{{ formatCount(lastRow) }}</span>
    <div class="join">
      <button class="btn btn-xs join-item" :disabled="page === 0" @click="$emit('go', 0)">First</button>
      <button class="btn btn-xs join-item" :disabled="page === 0" @click="$emit('go', page - 1)">Previous</button>
      <button class="btn btn-xs join-item" :disabled="page >= pageCount - 1" @click="$emit('go', page + 1)">Next</button>
      <button class="btn btn-xs join-item" :disabled="page >= pageCount - 1" @click="$emit('go', pageCount - 1)">Last</button>
    </div>
  </div>
</template>
