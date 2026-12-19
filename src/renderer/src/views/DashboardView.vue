<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DashboardSummary, SenderRow } from '@shared/domain'
import { call } from '../api'
import Monogram from '../components/Monogram.vue'
import { useNotifications } from '../stores/notifications'
import { useSyncStore } from '../stores/sync'
import { formatCount, formatDateTime, formatSize } from '../utils/format'

const notify = useNotifications()
const sync = useSyncStore()
const summary = ref<DashboardSummary | null>(null)
const topByCount = ref<SenderRow[]>([])
const topBySize = ref<SenderRow[]>([])

async function load() {
  try {
    const [s, count, size] = await Promise.all([
      call('dashboard:summary'),
      call('senders:list', { sort: 'count', limit: 10 }),
      call('senders:list', { sort: 'size', limit: 10 })
    ])
    summary.value = s
    topByCount.value = count.rows
    topBySize.value = size.rows
  } catch (err) {
    notify.error(err)
  }
}
watch(() => sync.revision, load, { immediate: true })

function syncState(a: DashboardSummary['accounts'][number]): string {
  if (sync.active.some((j) => j.accountId === a.id)) return 'In progress'
  if (a.lastSyncedAt) return formatDateTime(a.lastSyncedAt)
  return a.messageCount ? 'Not finished' : 'Never'
}
</script>

<template>
  <div class="page">
    <div v-if="summary" class="min-h-0 flex-1 overflow-auto text-sm">
      <p v-if="!summary.accounts.length" class="panel block p-4">
        Welcome to R3N Mailroom. <RouterLink to="/accounts" class="link link-primary">Add an email account</RouterLink> to begin.
      </p>
      <template v-else>
        <section class="panel px-1.5 pb-2">
          <h2 class="panel-title px-2.5">Synchronised mail</h2>
          <table class="data-table table table-sm">
            <thead>
              <tr>
                <th>Account</th><th>Email address</th><th class="text-right">Folders</th><th class="text-right">Messages</th>
                <th class="text-right">Unread</th><th class="text-right">Total size</th><th>Last synchronised</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in summary.accounts" :key="a.id">
                <td class="font-medium">{{ a.name }}</td>
                <td class="text-base-content/70">{{ a.email }}</td>
                <td class="num">{{ formatCount(a.syncedFolders) }}</td>
                <td class="num">{{ formatCount(a.messageCount) }}</td>
                <td class="num">{{ formatCount(a.unreadCount) }}</td>
                <td class="num">{{ formatSize(a.totalSize) }}</td>
                <td class="tabular-nums">{{ syncState(a) }}</td>
              </tr>
            </tbody>
            <tfoot v-if="summary.accounts.length > 1">
              <tr class="font-semibold text-base-content">
                <td colspan="3">All accounts</td>
                <td class="num">{{ formatCount(summary.messageCount) }}</td>
                <td class="num">{{ formatCount(summary.unreadCount) }}</td>
                <td class="num">{{ formatSize(summary.totalSize) }}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p v-if="!summary.messageCount" class="px-2.5 py-2">
            No messages stored yet. <RouterLink to="/accounts" class="link link-primary">Choose a folder to synchronise</RouterLink>.
          </p>
        </section>

        <div v-if="summary.messageCount" class="mt-1.5 grid gap-1.5 lg:grid-cols-2">
          <section v-for="list in [{ title: 'Most messages', rows: topByCount }, { title: 'Most storage', rows: topBySize }]" :key="list.title" class="panel px-1.5 pb-2">
            <h2 class="panel-title px-2.5">
              {{ list.title }}
              <RouterLink to="/senders" class="link link-hover text-xs font-normal text-base-content/60">All {{ formatCount(summary.senderCount) }} senders</RouterLink>
            </h2>
            <table class="data-table table table-sm table-fixed">
              <thead><tr><th>Sender</th><th class="w-24 text-right">Messages</th><th class="w-24 text-right">Size</th></tr></thead>
              <tbody>
                <tr v-for="s in list.rows" :key="s.senderKey" class="hoverable">
                  <td :title="s.senderKey">
                    <div class="flex items-center gap-2">
                      <Monogram :name="s.name || s.senderKey" />
                      <span class="truncate">{{ s.name || s.senderKey || '(no sender)' }} <span v-if="s.name" class="ml-1 text-xs text-base-content/60">{{ s.senderKey }}</span></span>
                    </div>
                  </td>
                  <td class="num">{{ formatCount(s.messageCount) }}</td>
                  <td class="num">{{ formatSize(s.totalSize) }}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </template>
    </div>
  </div>
</template>
