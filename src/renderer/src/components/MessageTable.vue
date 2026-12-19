<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { CleanupDecision, MessageRow } from '@shared/domain'
import type { MessageSort } from '@shared/schemas'
import { call } from '../api'
import { usePagedQuery } from '../composables/usePagedQuery'
import { useVirtualRows } from '../composables/useVirtualRows'
import { useAccountsStore } from '../stores/accounts'
import { useAppStore } from '../stores/app'
import { formatDateTime, formatSize } from '../utils/format'
import AppIcon from './AppIcon.vue'
import Monogram from './Monogram.vue'
import SortHeader from './SortHeader.vue'
import TablePager from './TablePager.vue'

const props = defineProps<{
  filters: { accountId: number | null; folderId: number | null; senderKey?: string | null; search?: string; unreadOnly?: boolean; cleanup?: { show: 'undecided' | CleanupDecision; groupBy: 'sender' | 'domain'; key: string } }
  /** For lists that only hold one sender. */
  hideSender?: boolean
}>()

const app = useAppStore()
const accounts = useAccountsStore()
/** With a single account the column would repeat one name on every row. */
const showAccount = computed(() => accounts.accounts.length > 1)
const columns = computed(() => 5 + Number(!props.hideSender) + Number(showAccount.value))
const query = usePagedQuery<MessageRow, MessageSort>({
  fetch: (request) => call('messages:list', { ...props.filters, ...request }),
  filters: () => props.filters,
  pageSize: computed(() => app.messagesPerPage),
  initialSort: 'received',
  ascending: ['sender', 'subject', 'account', 'folder']
})

const scroller = ref<HTMLElement>()
const body = ref<HTMLElement>()
const virt = useVirtualRows(scroller, computed(() => query.rows.value.length), { estimate: 29 })
const visible = computed(() => query.rows.value.slice(virt.start.value, virt.end.value))

watch(query.rows, async () => {
  await nextTick()
  virt.measure(body.value?.querySelector<HTMLElement>('tr[data-row]'))
})
watch([query.page, query.sort, query.direction, () => props.filters], () => scroller.value?.scrollTo({ top: 0 }))

const addressee = (m: MessageRow) => m.recipients.map((r) => `${r.kind === 'to' ? 'To' : r.kind === 'cc' ? 'Cc' : 'Bcc'}: ${r.name ? `${r.name} <${r.address}>` : r.address}`).join('\n')
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div ref="scroller" class="page-body" :aria-busy="query.loading.value" @scroll.passive="virt.onScroll">
      <table class="data-table table table-sm table-pin-rows table-fixed">
        <thead>
          <tr>
            <th class="w-8"><span class="sr-only">Read status</span></th>
            <SortHeader v-if="!hideSender" class="w-56" :state="query.ariaSort('sender')" @sort="query.sortOn('sender')">Sender</SortHeader>
            <SortHeader :state="query.ariaSort('subject')" @sort="query.sortOn('subject')">Subject</SortHeader>
            <SortHeader class="w-40" :state="query.ariaSort('received')" @sort="query.sortOn('received')">Received</SortHeader>
            <SortHeader v-if="showAccount" class="w-32" :state="query.ariaSort('account')" @sort="query.sortOn('account')">Account</SortHeader>
            <SortHeader class="w-32" :state="query.ariaSort('folder')" @sort="query.sortOn('folder')">Folder</SortHeader>
            <SortHeader class="w-24" right :state="query.ariaSort('size')" @sort="query.sortOn('size')">Size</SortHeader>
          </tr>
        </thead>
        <tbody ref="body">
          <tr v-if="virt.topPad.value" aria-hidden="true"><td :colspan="columns" class="border-0 p-0" :style="{ height: `${virt.topPad.value}px` }" /></tr>
          <tr v-if="query.loaded.value && !query.rows.value.length">
            <td :colspan="columns" class="py-8 text-center text-base-content/60"><slot name="empty">No messages match.</slot></td>
          </tr>
          <tr v-for="m in visible" :key="m.id" data-row class="hoverable" :class="m.isRead ? 'text-base-content/70' : 'font-semibold'">
            <td>
              <span v-if="!m.isRead" class="block size-2 rounded-full bg-primary" title="Unread"><span class="sr-only">Unread</span></span>
            </td>
            <td v-if="!hideSender" :title="m.senderAddress">
              <div class="flex items-center gap-2"><Monogram :name="m.senderName || m.senderAddress" /><span class="truncate">{{ m.senderName || m.senderAddress || '(no sender)' }}</span></div>
            </td>
            <td :title="`${m.subject}\n${addressee(m)}`">
              <div class="flex items-center gap-1.5">
                <span class="truncate" :class="{ 'italic text-base-content/60': !m.subject }">{{ m.subject || '(no subject)' }}</span>
                <AppIcon v-if="m.isFlagged" name="flag" :size="13" class="text-brand" />
                <AppIcon v-if="m.attachmentCount" name="attachment" :size="13" class="text-base-content/60" />
                <span v-if="m.isFlagged" class="sr-only">Flagged</span>
                <span v-if="m.attachmentCount" class="sr-only">Has attachments</span>
              </div>
            </td>
            <td class="whitespace-nowrap tabular-nums" :title="m.sentAt ? `Sent ${formatDateTime(m.sentAt)}` : undefined">{{ formatDateTime(m.receivedAt) }}</td>
            <td v-if="showAccount" class="truncate font-normal" :title="m.accountName">{{ m.accountName }}</td>
            <td class="truncate font-normal" :title="m.folderPath">{{ m.folderPath }}</td>
            <td class="num font-normal">{{ formatSize(m.size) }}</td>
          </tr>
          <tr v-if="virt.bottomPad.value" aria-hidden="true"><td :colspan="columns" class="border-0 p-0" :style="{ height: `${virt.bottomPad.value}px` }" /></tr>
        </tbody>
      </table>
    </div>
    <TablePager
      what="message"
      :total="query.total.value"
      :first-row="query.firstRow.value"
      :last-row="query.lastRow.value"
      :page="query.page.value"
      :page-count="query.pageCount.value"
      @go="query.goTo"
    />
  </div>
</template>
