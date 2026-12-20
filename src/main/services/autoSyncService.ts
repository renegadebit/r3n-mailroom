import { isSyncActive } from '@shared/domain'
import type { AccountRepository } from '../repositories/accountRepository'
import type { FolderRepository } from '../repositories/folderRepository'
import type { createSettingsRepository } from '../repositories/settingsRepository'
import type { CleanupService } from './cleanupService'
import type { SyncService } from './syncService'

interface Deps {
  settings: Pick<ReturnType<typeof createSettingsRepository>, 'getAll'>
  accounts: AccountRepository
  folders: FolderRepository
  sync: SyncService
  cleanup: Pick<CleanupService, 'status'>
}

/** Short, so that a changed setting or waking from sleep takes effect soon. */
const TICK_MS = 30_000

/** Checks for new mail when the app starts and then at the interval from Settings. */
export function createAutoSyncService({ settings, accounts, folders, sync, cleanup }: Deps) {
  let lastRun: number | null = null
  let timer: ReturnType<typeof setInterval> | undefined

  /** Queue every folder the user has synchronised before. Returns false if the mailbox is busy. */
  function checkNow(now = Date.now()): boolean {
    if (cleanup.status()?.state === 'running' || sync.status().some(isSyncActive)) return false
    lastRun = now
    for (const account of accounts.list()) {
      for (const f of folders.list(account.id)) {
        if (f.lastSyncedAt && f.selectable && f.onServer) sync.start(f.id, { automatic: true })
      }
    }
    return true
  }

  function tick(now = Date.now()): void {
    const minutes = settings.getAll().autoSyncMinutes
    if (minutes > 0 && (lastRun === null || now - lastRun >= minutes * 60_000)) checkNow(now)
  }

  return {
    checkNow,
    tick,
    /** The delay gives the network time to connect when Windows has just started. */
    start(delayMs = 0): void {
      const begin = (): void => {
        tick()
        timer = setInterval(tick, TICK_MS)
      }
      if (delayMs) timer = setTimeout(begin, delayMs)
      else begin()
    },
    stop: (): void => clearTimeout(timer)
  }
}
export type AutoSyncService = ReturnType<typeof createAutoSyncService>
