import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Account, Folder } from '@shared/domain'
import { call } from '../api'

/** Accounts and their folders, shared by the Accounts screen and the folder filters. */
export const useAccountsStore = defineStore('accounts', () => {
  const accounts = ref<Account[]>([])
  const folders = ref<Record<number, Folder[]>>({})

  /** Folders with something to show, grouped by account. */
  const synced = computed(() =>
    accounts.value
      .map((account) => ({ account, folders: (folders.value[account.id] ?? []).filter((f) => f.localCount > 0 || f.lastSyncedAt) }))
      .filter((g) => g.folders.length > 0)
  )

  async function loadFolders(accountId: number) {
    folders.value[accountId] = await call('folders:list', { accountId })
  }
  async function load() {
    accounts.value = await call('accounts:list')
    folders.value = Object.fromEntries(await Promise.all(accounts.value.map(async (a) => [a.id, await call('folders:list', { accountId: a.id })])))
  }
  async function refreshFolders(accountId: number) {
    folders.value[accountId] = await call('folders:refresh', { accountId })
  }

  return { accounts, folders, synced, load, loadFolders, refreshFolders }
})
