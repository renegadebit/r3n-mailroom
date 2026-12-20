import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { isSyncActive, type SyncStatus } from '@shared/domain'
import { call } from '../api'
import { useAccountsStore } from './accounts'
import { useNotifications } from './notifications'

const REFRESH_MS = 2000

/** Progress of synchronisation, pushed from the main process. */
export const useSyncStore = defineStore('sync', () => {
  const accounts = useAccountsStore()
  const notify = useNotifications()
  const jobs = ref<Record<number, SyncStatus>>({})
  /** Goes up when stored messages may have changed; lists watch it to reload. */
  const revision = ref(0)
  let lastRefresh = 0

  const active = computed(() => Object.values(jobs.value).filter(isSyncActive))
  const running = computed(() => active.value.find((j) => j.state === 'running') ?? null)

  function changed() {
    lastRefresh = Date.now()
    revision.value++
  }

  function receive(status: SyncStatus) {
    jobs.value[status.folderId] = status
    if (!isSyncActive(status)) {
      changed()
      // The account may just have been removed, in which case there is nothing to reload.
      if (accounts.accounts.some((a) => a.id === status.accountId)) void accounts.loadFolders(status.accountId).catch(() => {})
      // Being offline for a while should not raise a message every few minutes.
      if (status.state === 'error' && !status.automatic) notify.error(`${status.accountName} · ${status.folderPath}: ${status.error}`)
    } else if (status.phase === 'downloading' && Date.now() - lastRefresh > REFRESH_MS) changed()
  }

  async function init() {
    window.r3n.on('sync:progress', receive)
    for (const status of await call('sync:status')) jobs.value[status.folderId] = status
  }

  async function start(folderId: number) {
    try {
      await call('sync:start', { folderId })
    } catch (err) {
      notify.error(err)
    }
  }

  return { jobs, active, running, revision, init, start, changed, cancel: (folderId: number) => call('sync:cancel', { folderId }).catch(notify.error) }
})

/** One line describing a job, for the header and the folder list. */
export function describeSync(s: SyncStatus): string {
  const n = (value: number) => value.toLocaleString('en-GB')
  switch (s.state) {
    case 'queued':
      return 'Waiting'
    case 'cancelled':
      return 'Cancelled'
    case 'error':
      return s.error ?? 'Failed'
    case 'done': {
      const parts = [s.added && `${n(s.added)} new`, s.updated && `${n(s.updated)} updated`, s.removed && `${n(s.removed)} removed`, s.skipped && `${n(s.skipped)} unreadable`].filter(Boolean)
      return parts.length ? parts.join(', ') : 'Up to date'
    }
    case 'running':
      if (s.phase === 'connecting') return 'Connecting'
      return `${s.phase === 'checking' ? 'Checking' : 'Downloading'} ${n(s.processed)} of ${n(s.total)}`
  }
}
