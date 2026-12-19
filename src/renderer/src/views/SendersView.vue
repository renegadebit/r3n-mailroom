<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { SenderRow } from '@shared/domain'
import type { SenderSort } from '@shared/schemas'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import FolderFilter, { type Scope } from '../components/FolderFilter.vue'
import MessageTable from '../components/MessageTable.vue'
import Monogram from '../components/Monogram.vue'
import SortHeader from '../components/SortHeader.vue'
import TablePager from '../components/TablePager.vue'
import { useDebounced } from '../composables/useDebounced'
import { usePagedQuery } from '../composables/usePagedQuery'
import { useAccountsStore } from '../stores/accounts'
import { useAppStore } from '../stores/app'
import { formatCount, formatDate, formatSize } from '../utils/format'

const app = useAppStore()
const accounts = useAccountsStore()
const scope = ref<Scope>({ accountId: null, folderId: null })
const search = ref('')
const appliedSearch = useDebounced(search)
const selected = ref<{ senderKey: string; label: string } | null>(null)

const query = usePagedQuery<SenderRow, SenderSort>({
  fetch: (request) => call('senders:list', { ...scope.value, search: appliedSearch.value, ...request }),
  filters: () => [scope.value, appliedSearch.value],
  pageSize: computed(() => app.messagesPerPage),
  initialSort: 'count',
  ascending: ['sender']
})

const scroller = ref<HTMLElement>()
watch([query.page, query.sort, query.direction], () => scroller.value?.scrollTo({ top: 0 }))

const messageFilters = computed(() => ({ ...scope.value, senderKey: selected.value?.senderKey ?? null }))
const select = (s: SenderRow) => (selected.value = { senderKey: s.senderKey, label: s.name ? `${s.name} <${s.senderKey}>` : s.senderKey || '(no sender)' })
</script>

<template>
  <div class="page">
    <section class="panel flex-1" aria-label="Senders">
    <div class="page-toolbar">
      <input v-model="search" type="search" class="input input-sm w-72" maxlength="200" placeholder="Search name or address" aria-label="Search name or address" />
      <FolderFilter v-model="scope" />
    </div>

      <div ref="scroller" class="page-body" :aria-busy="query.loading.value">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th>Name</th>
              <SortHeader :state="query.ariaSort('sender')" @sort="query.sortOn('sender')">Email address</SortHeader>
              <SortHeader right :state="query.ariaSort('count')" @sort="query.sortOn('count')">Messages</SortHeader>
              <SortHeader right :state="query.ariaSort('unread')" @sort="query.sortOn('unread')">Unread</SortHeader>
              <SortHeader right :state="query.ariaSort('size')" @sort="query.sortOn('size')">Total size</SortHeader>
              <SortHeader :state="query.ariaSort('first')" @sort="query.sortOn('first')">First received</SortHeader>
              <SortHeader :state="query.ariaSort('last')" @sort="query.sortOn('last')">Most recent</SortHeader>
            </tr>
          </thead>
          <tbody>
            <tr v-if="query.loaded.value && !query.rows.value.length">
              <td colspan="7" class="py-8 text-center text-base-content/60">
                <template v-if="appliedSearch || accounts.synced.length">No senders match.</template>
                <template v-else>Senders appear here once a folder has been synchronised. <RouterLink to="/accounts" class="link">Go to Accounts</RouterLink></template>
              </td>
            </tr>
            <tr
              v-for="s in query.rows.value"
              :key="s.senderKey"
              data-sender
              tabindex="0"
              class="hoverable cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              :aria-selected="selected?.senderKey === s.senderKey"
              @click="select(s)"
              @keydown.enter="select(s)"
            >
              <td class="max-w-64" :title="s.name"><div class="flex items-center gap-2"><Monogram :name="s.name || s.senderKey" /><span class="truncate">{{ s.name }}</span></div></td>
              <td class="max-w-80 truncate" :title="s.senderKey">{{ s.senderKey || '(no sender)' }}</td>
              <td class="num">{{ formatCount(s.messageCount) }}</td>
              <td class="num" :class="{ 'text-base-content/40': !s.unreadCount }">{{ formatCount(s.unreadCount) }}</td>
              <td class="num">{{ formatSize(s.totalSize) }}</td>
              <td class="whitespace-nowrap tabular-nums">{{ formatDate(s.firstReceivedAt) }}</td>
              <td class="whitespace-nowrap tabular-nums">{{ formatDate(s.lastReceivedAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <TablePager
        what="sender"
        :total="query.total.value"
        :first-row="query.firstRow.value"
        :last-row="query.lastRow.value"
        :page="query.page.value"
        :page-count="query.pageCount.value"
        @go="query.goTo"
      />
    </section>

    <section v-if="selected" class="panel h-1/2" aria-label="Messages from this sender">
      <div class="flex items-center gap-2 px-4 pt-2 text-sm">
        <span class="truncate font-semibold">{{ selected.label }}</span>
        <div class="flex-1" />
        <button class="btn btn-ghost btn-xs btn-square" title="Close messages" aria-label="Close messages" @click="selected = null"><AppIcon name="close" :size="14" /></button>
      </div>
      <MessageTable class="min-h-0 flex-1" :filters="messageFilters" hide-sender />
    </section>
  </div>
</template>
