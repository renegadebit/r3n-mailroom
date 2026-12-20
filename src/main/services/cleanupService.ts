import { isSyncActive, type SyncStatus, type CleanupPart, type CleanupPlan, type CleanupRun, type CleanupStatus, type WideRuleFields, type WideRuleTrial } from '@shared/domain'
import type { CleanupStartInput } from '@shared/schemas'
import { EngineError } from '../engine/errors'
import type { MailEngine, MovedBatch } from '../engine/types'
import { AppError } from '../errors'
import type { AccountRepository } from '../repositories/accountRepository'
import type { MoveGroup, MoveRepository } from '../repositories/moveRepository'
import type { CredentialService } from './credentialService'
import type { JobQueue } from './jobQueue'
import type { SyncService } from './syncService'

interface Deps {
  accounts: AccountRepository
  moves: MoveRepository
  credentials: CredentialService
  engine: MailEngine
  sync: SyncService
  queue: JobQueue
  onProgress: (status: CleanupStatus) => void
  logger: { error(message: string, err?: unknown): void }
}

/**
 * Carries out Cleanup Queue decisions: the only part of Mailroom that changes a mailbox. It
 * moves messages to the account's own bin or archive folder and never deletes any.
 */
export function createCleanupService({ accounts, moves, credentials, engine, sync, queue, onProgress, logger }: Deps) {
  let status: CleanupStatus | null = null
  let abort = new AbortController()
  let shuttingDown = false
  /** Accounts synchronised since automatic rules last ran. */
  const refreshed = new Set<number>()
  const isActive = () => status?.state === 'running'

  function assertIdle(): void {
    if (isActive()) throw new AppError('CONFLICT', 'Email is being moved. Wait for it to finish, or stop it.')
  }

  function run({ kind, automatic }: Pick<CleanupStatus, 'kind' | 'automatic'>, groups: MoveGroup[], record: (group: MoveGroup, batch: MovedBatch) => void, done: () => void): CleanupStatus {
    const job: CleanupStatus = { kind, automatic, state: 'running', processed: 0, total: groups.reduce((n, g) => n + g.uids.length, 0), moved: 0, flagged: 0, unread: 0, missing: 0, error: null }
    const control = new AbortController()
    status = job
    abort = control
    const report = () => onProgress({ ...job })
    report()

    void queue.run(async () => {
      let storeError: unknown
      try {
        for (const group of groups) {
          if (control.signal.aborted) break
          const account = accounts.get(group.accountId)
          if (!account) continue
          const { host, port, security, username } = account
          const password = await credentials.read(account.id)
          await engine.moveMessages(
            { host, port, security, username, password },
            { from: group.fromPath, to: group.toPath, uidValidity: group.uidValidity, uids: group.uids, leaveFlagged: kind === 'apply', onlyIfRead: group.onlyIfRead },
            {
              moved: async (batch) => {
                // Already done on the server, so it is recorded even when stopping.
                try {
                  record(group, batch)
                } catch (err) {
                  storeError = err
                  throw err
                }
                job.moved += batch.moved.length
                job.flagged += batch.flagged.length
                job.unread += batch.unread.length
                job.missing += batch.missing.length
                job.processed += batch.moved.length + batch.flagged.length + batch.unread.length + batch.missing.length
                report()
              }
            },
            control.signal
          )
        }
        job.state = control.signal.aborted ? 'stopped' : 'done'
      } catch (err) {
        const cause = storeError ?? err
        if (control.signal.aborted && cause instanceof EngineError && cause.kind === 'cancelled') job.state = 'stopped'
        else {
          job.state = 'error'
          if (cause instanceof AppError || cause instanceof EngineError) job.error = cause.message
          else {
            logger.error('Moving email failed', cause)
            job.error = 'Something went wrong on this computer while moving email. See the application log for details.'
          }
        }
      }
      try {
        done()
      } catch (err) {
        logger.error('Finishing a cleanup failed', err)
      }
      report()
    })
    return { ...job }
  }

  function assertCanStart(): void {
    assertIdle()
    if (sync.status().some(isSyncActive)) throw new AppError('CONFLICT', 'Wait for synchronisation to finish first.')
  }

  function apply(groups: MoveGroup[], automatic: boolean): CleanupStatus {
    const runId = moves.beginRun(automatic)
    return run({ kind: 'apply', automatic }, groups, (group, batch) => moves.recordMoved(runId, group, batch), () => moves.endRun(runId))
  }

  return {
    /** Tell this service that a synchronisation ended. Automatic rules run once none are left. */
    afterSync(ended: SyncStatus): void {
      if (ended.state === 'done') refreshed.add(ended.accountId)
      if (shuttingDown || !refreshed.size || isActive() || sync.status().some(isSyncActive)) return
      const accountIds = [...refreshed]
      refreshed.clear()
      try {
        const groups = moves.automaticGroups(accountIds)
        if (groups.length) apply(groups, true)
      } catch (err) {
        logger.error('Automatic rules could not run', err)
      }
    },

    tryRule: (rule: WideRuleFields): WideRuleTrial => moves.tryRule(rule),

    plan: (actions: CleanupPart[]): CleanupPlan => moves.plan(actions, new Date().toISOString()),

    /** Moves what `plan` described. Refused if that is no longer the same set of messages. */
    start({ actions, asOf, token, limit }: CleanupStartInput): CleanupStatus {
      assertCanStart()
      const groups = moves.groups(actions, asOf, token, limit)
      if (!groups) throw new AppError('CONFLICT', 'Your email or decisions changed after this preview was made. Check the new preview and try again.')
      if (!groups.length) throw new AppError('CONFLICT', 'There is nothing to move.')
      return apply(groups, false)
    },

    /**
     * Moves a run's messages back to the folders they came from, then synchronises those folders.
     * The rules that moved them stop being automatic, or the same email would be moved again.
     */
    restore(runId: number): CleanupStatus {
      assertCanStart()
      const groups = moves.restorable(runId)
      if (!groups.length) throw new AppError('CONFLICT', 'There is nothing left to put back.')
      moves.stopAutomatic(runId)
      return run({ kind: 'restore', automatic: false }, groups, (group, batch) => moves.recordRestored(runId, group, batch), () => {
        if (abort.signal.aborted) return
        for (const id of new Set(groups.map((g) => moves.folderId(g.accountId, g.toPath)))) if (id !== undefined) sync.start(id)
      })
    },

    runs: (): CleanupRun[] => moves.runs(),
    status: (): CleanupStatus | null => status && { ...status },
    stop: (): void => abort.abort(),
    /** Stop, and start nothing more. */
    shutDown(): void {
      shuttingDown = true
      abort.abort()
    },
    assertIdle
  }
}
export type CleanupService = ReturnType<typeof createCleanupService>
