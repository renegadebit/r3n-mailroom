<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isSyncActive, type Account } from '@shared/domain'
import { call } from '../api'
import AccountDialog from '../components/AccountDialog.vue'
import AppIcon from '../components/AppIcon.vue'
import Monogram from '../components/Monogram.vue'
import { useAccountsStore } from '../stores/accounts'
import { useNotifications } from '../stores/notifications'
import { describeSync, useSyncStore } from '../stores/sync'
import { formatCount, formatDateTime } from '../utils/format'

const accounts = useAccountsStore()
const sync = useSyncStore()
const notify = useNotifications()
const editor = ref<InstanceType<typeof AccountDialog>>()
const removeDialog = ref<HTMLDialogElement>()
const selectedId = ref<number | null>(accounts.accounts[0]?.id ?? null)
const refreshing = ref<number | null>(null)
const removing = ref(false)

const selected = computed(() => accounts.accounts.find((a) => a.id === selectedId.value) ?? null)
const folders = computed(() => (selected.value && accounts.folders[selected.value.id]) || [])
const syncing = computed(() => sync.active.some((j) => j.accountId === selectedId.value))

watch(selected, (account) => {
  if (!account) selectedId.value = accounts.accounts[0]?.id ?? null
})

async function refresh(accountId: number) {
  refreshing.value = accountId
  try {
    await accounts.refreshFolders(accountId)
  } catch (err) {
    notify.error(err)
  } finally {
    refreshing.value = null
  }
}

async function onSaved(account: Account, isNew: boolean) {
  await accounts.load()
  sync.changed()
  selectedId.value = account.id
  notify.success(isNew ? 'Account added' : 'Account saved')
  if (!accounts.folders[account.id]?.length) await refresh(account.id)
}

async function remove() {
  if (!selected.value) return
  removing.value = true
  try {
    await call('accounts:delete', { id: selected.value.id })
    removeDialog.value?.close()
    await accounts.load()
    sync.changed()
    notify.success('Account removed from this computer')
  } catch (err) {
    notify.error(err)
  } finally {
    removing.value = false
  }
}
</script>

<template>
  <div class="page">
    <section v-if="!accounts.accounts.length" class="panel p-4 text-sm">
      <p class="font-semibold">No accounts yet</p>
      <p class="mt-1 max-w-xl text-base-content/70">Add an IMAP account to list its folders, then choose which folders to synchronise. You need the server name, port, username and password from your email provider.</p>
      <p class="mt-1 text-base-content/70">Synchronising only reads. Email moves only when you carry out Cleanup Queue decisions, or make a rule automatic.</p>
      <button class="btn btn-primary btn-sm mt-3 self-start" data-testid="add-account" @click="editor?.open()"><AppIcon name="plus" /> Add account</button>
    </section>

    <div v-else class="flex min-h-0 flex-1 gap-1.5">
      <section class="panel w-64 shrink-0" aria-label="Accounts">
        <div class="p-2"><button class="btn btn-primary btn-sm w-full" data-testid="add-account" @click="editor?.open()"><AppIcon name="plus" /> Add account</button></div>
        <ul class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2">
          <li v-for="a in accounts.accounts" :key="a.id">
            <button class="list-item" :aria-current="a.id === selectedId" @click="selectedId = a.id">
              <span class="flex items-center gap-2.5">
                <Monogram :name="a.name" />
                <span class="min-w-0">
                  <span class="block truncate font-medium">{{ a.name }}</span>
                  <span class="block truncate text-xs text-base-content/60">{{ a.email }}</span>
                </span>
              </span>
            </button>
          </li>
        </ul>
        <p class="p-3 text-xs text-base-content/60">Synchronising only reads. Email moves only when you carry out Cleanup Queue decisions, or make a rule automatic.</p>
      </section>

      <section v-if="selected" class="panel flex-1" aria-label="Folders">
        <div class="page-toolbar">
          <div class="min-w-0 pl-1">
            <h2 class="truncate text-sm font-semibold">{{ selected.name }}</h2>
            <p class="truncate text-xs text-base-content/60">{{ selected.username }} · {{ selected.host }}:{{ selected.port }} · {{ selected.security === 'tls' ? 'TLS' : 'STARTTLS' }}</p>
          </div>
          <div class="flex-1" />
          <button class="btn btn-sm" :disabled="syncing" :title="syncing ? 'Wait for synchronisation to finish' : undefined" @click="editor?.open(selected)">
            <AppIcon name="edit" /> Edit
          </button>
          <button class="btn btn-sm" :disabled="refreshing !== null" title="Ask the server for its folders and message counts" @click="refresh(selected.id)">
            <span v-if="refreshing === selected.id" class="loading loading-spinner loading-xs" /><AppIcon v-else name="sync" /> Refresh folders
          </button>
          <button class="btn btn-ghost btn-sm text-error" @click="removeDialog?.showModal()"><AppIcon name="trash" /> Remove</button>
        </div>
        <div class="page-body">
          <table class="data-table table table-sm table-pin-rows">
            <thead>
              <tr>
                <th>Folder</th>
                <th class="text-right">On server</th>
                <th class="text-right">Unread</th>
                <th class="text-right">Stored here</th>
                <th>Last synchronised</th>
                <th>Status</th>
                <th class="w-24"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!folders.length">
                <td colspan="7" class="py-8 text-center text-base-content/60">
                  {{ refreshing === selected.id ? 'Reading folders from the server…' : 'No folders yet. Choose Refresh folders to read them from the server.' }}
                </td>
              </tr>
              <tr v-for="f in folders" :key="f.id" class="hoverable" :class="{ 'text-base-content/60': !f.selectable || !f.onServer }">
                <td :title="f.path">
                  <span :style="{ paddingLeft: `${f.depth * 1.1}rem` }">{{ f.name }}</span>
                  <span v-if="f.specialUse" class="ml-2 text-xs text-base-content/50">{{ f.specialUse.replace('\\', '') }}</span>
                  <span v-if="!f.onServer" class="badge badge-warning badge-soft badge-xs ml-2" title="The server no longer lists this folder. Its stored messages are kept.">not on server</span>
                </td>
                <td class="num">{{ f.selectable ? formatCount(f.messageCount) : '' }}</td>
                <td class="num">{{ f.selectable ? formatCount(f.unreadCount) : '' }}</td>
                <td class="num">{{ f.selectable ? formatCount(f.localCount) : '' }}</td>
                <td class="whitespace-nowrap tabular-nums">{{ f.lastSyncedAt ? formatDateTime(f.lastSyncedAt) : f.selectable ? 'Never' : '' }}</td>
                <td class="max-w-72 truncate" :class="{ 'text-error': sync.jobs[f.id]?.state === 'error' }" :title="sync.jobs[f.id]?.error ?? undefined">
                  <span v-if="sync.jobs[f.id]" class="tabular-nums">{{ describeSync(sync.jobs[f.id]!) }}</span>
                </td>
                <td class="text-right">
                  <button v-if="isSyncActive(sync.jobs[f.id])" class="btn btn-xs" @click="sync.cancel(f.id)">Cancel</button>
                  <button v-else-if="f.selectable && f.onServer" class="btn btn-xs" @click="sync.start(f.id)">Synchronise</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <AccountDialog ref="editor" @saved="onSaved" />

    <dialog ref="removeDialog" class="modal">
      <div class="modal-box max-w-md">
        <h3 class="font-semibold">Remove {{ selected?.name }}?</h3>
        <p class="mt-2 text-sm">
          This deletes the account's settings, its saved password and its stored message list from this computer. Cleanup Queue decisions are kept. Your email stays on the server, unchanged.
        </p>
        <div class="modal-action">
          <button class="btn btn-sm" :disabled="removing" @click="removeDialog?.close()">Cancel</button>
          <button class="btn btn-error btn-sm" :disabled="removing" @click="remove"><span v-if="removing" class="loading loading-spinner loading-xs" /> Remove account</button>
        </div>
      </div>
    </dialog>
  </div>
</template>
