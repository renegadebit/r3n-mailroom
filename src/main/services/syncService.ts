import { isSyncActive, type SyncStatus } from '@shared/domain'
import { EngineError } from '../engine/errors'
import type { MailEngine, SyncSink } from '../engine/types'
import { AppError, notFound } from '../errors'
import type { AccountRepository } from '../repositories/accountRepository'
import type { FolderRepository } from '../repositories/folderRepository'
import type { SyncRepository, SyncTarget } from '../repositories/syncRepository'
import type { AlertService } from './alertService'
import type { CredentialService } from './credentialService'
import type { JobQueue } from './jobQueue'

interface Deps {
  accounts: AccountRepository
  folders: FolderRepository
  store: SyncRepository
  credentials: CredentialService
  engine: MailEngine
  queue: JobQueue
  alerts: AlertService
  onProgress: (status: SyncStatus) => void
  logger: { error(message: string, err?: unknown): void }
}

interface Job {
  status: SyncStatus
  abort: AbortController
  finished: Promise<void>
  /** The user asked for this folder while an automatic run was busy with it. */
  again: boolean
}

const PROGRESS_INTERVAL_MS = 150

/** Copies folders from the server one at a time. Nothing here writes to the server. */
export function createSyncService({ accounts, folders, store, credentials, engine, queue, alerts, onProgress, logger }: Deps) {
  /** The latest job of each folder, kept after it ends so the outcome stays visible. */
  const jobs = new Map<number, Job>()

  async function run(job: Job): Promise<void> {
    const { status, abort } = job
    let lastSent = 0
    const report = (force = false) => {
      const now = Date.now()
      if (!force && now - lastSent < PROGRESS_INTERVAL_MS) return
      lastSent = now
      onProgress({ ...status })
    }
    if (abort.signal.aborted) {
      status.state = 'cancelled'
      return report(true)
    }

    let full = true
    let watching: ReturnType<AlertService['watch']> | undefined
    /** A local failure (disk full, say) must not be reported as a server problem. */
    let storeError: unknown
    const guard = <A extends unknown[], R>(write: (...args: A) => R) =>
      async (...args: A): Promise<R> => {
        // A cancelled job may belong to an account that is about to be removed.
        abort.signal.throwIfAborted()
        try {
          return write(...args)
        } catch (err) {
          storeError = err
          throw err
        }
      }

    try {
      status.state = 'running'
      report(true)
      const account = accounts.get(status.accountId)
      const folder = folders.get(status.folderId)
      if (!account || !folder) throw notFound('Folder', status.folderId)
      watching = alerts.watch(folder, account.email)
      const { host, port, security, username } = account
      const password = await credentials.read(account.id)
      const target: SyncTarget = { accountId: account.id, folderId: folder.id, uidValidity: 0 }

      const sink: SyncSink = {
        opened: guard((opened) => {
          target.uidValidity = opened.uidValidity
          const { removed, fromUid } = store.begin(target, opened.messageCount, status.automatic)
          status.removed += removed
          full = fromUid === 1
          if (full) {
            status.phase = 'checking'
            status.total = opened.messageCount
            report(true)
          }
          return fromUid
        }),
        flags: guard((batch) => {
          const { missing, updated } = store.applyFlags(target, batch)
          status.updated += updated
          status.processed += batch.length
          report()
          return missing
        }),
        flagsComplete: guard((missing) => {
          // Otherwise older messages were not looked at, which says nothing about them.
          if (full) status.removed += store.removeUnseen(target.folderId)
          status.phase = 'downloading'
          status.processed = 0
          status.total = missing
          report(true)
        }),
        messages: guard((batch, skipped) => {
          const added = store.insertBatch(target, batch)
          status.added += added.length
          watching?.added(added)
          status.skipped += skipped
          status.processed += batch.length + skipped
          report()
        })
      }
      await engine.syncFolder({ host, port, security, username, password }, folder.path, sink, abort.signal)
      store.finish(folder.id, full)
      status.state = 'done'
    } catch (err) {
      if (abort.signal.aborted) status.state = 'cancelled'
      else {
        const cause = storeError ?? err
        status.state = 'error'
        if (cause instanceof AppError || cause instanceof EngineError) status.error = cause.message
        else {
          logger.error('Synchronisation failed', cause)
          status.error = 'The messages could not be stored on this computer. See the application log for details.'
        }
      }
    }
    // Also after a failure: what arrived before it is stored, so it will not count as new again.
    watching?.ended()
    report(true)
  }

  const isActive = (accountId: number) => [...jobs.values()].some((j) => j.status.accountId === accountId && isSyncActive(j.status))

  const service = {
    /**
     * Queue a folder. Asking again while it is queued or running returns the existing job, but
     * the user always gets a full synchronisation, which an automatic one may not be.
     */
    start(folderId: number, { automatic = false } = {}): SyncStatus {
      const existing = jobs.get(folderId)
      if (existing && isSyncActive(existing.status)) {
        if (!automatic && existing.status.automatic) {
          if (existing.status.state === 'queued') existing.status.automatic = false
          else existing.again = true
        }
        return { ...existing.status }
      }
      const folder = folders.get(folderId)
      const account = folder && accounts.get(folder.accountId)
      if (!folder || !account) throw notFound('Folder', folderId)
      if (!folder.selectable || !folder.onServer) throw new AppError('CONFLICT', `“${folder.name}” cannot be synchronised: the server has no messages under that name.`)

      const status: SyncStatus = {
        folderId,
        accountId: account.id,
        accountName: account.name,
        folderPath: folder.path,
        automatic,
        state: 'queued',
        phase: 'connecting',
        processed: 0,
        total: 0,
        added: 0,
        updated: 0,
        removed: 0,
        skipped: 0,
        error: null
      }
      const job: Job = { status, abort: new AbortController(), finished: Promise.resolve(), again: false }
      job.finished = queue.run(async () => {
        await run(job)
        if (job.again && !job.abort.signal.aborted) service.start(folderId)
      })
      jobs.set(folderId, job)
      onProgress({ ...status })
      return { ...status }
    },

    cancel(folderId: number): void {
      jobs.get(folderId)?.abort.abort()
    },

    status: (): SyncStatus[] => [...jobs.values()].map((j) => ({ ...j.status })),
    isActive,

    /** Stop an account's jobs, wait until they have let go of the database, and forget them. */
    async stopAccount(accountId: number): Promise<void> {
      const mine = [...jobs.entries()].filter(([, j]) => j.status.accountId === accountId)
      for (const [, job] of mine) job.abort.abort()
      await Promise.all(mine.map(([, job]) => job.finished))
      for (const [folderId] of mine) jobs.delete(folderId)
    },

    /** Stop everything, for quitting. */
    async stopAll(): Promise<void> {
      for (const job of jobs.values()) job.abort.abort()
      await queue.idle()
    }
  }
  return service
}
export type SyncService = ReturnType<typeof createSyncService>
