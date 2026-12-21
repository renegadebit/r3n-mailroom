import { isSyncActive, type CleanupStatus, type SyncStatus } from '@shared/domain'
import type { Db } from './db/connection'
import type { MailEngine } from './engine/types'
import { createAccountRepository } from './repositories/accountRepository'
import { createAlertRepository } from './repositories/alertRepository'
import { createCleanupRepository } from './repositories/cleanupRepository'
import { createDashboardRepository } from './repositories/dashboardRepository'
import { createFolderRepository } from './repositories/folderRepository'
import { createMessageRepository } from './repositories/messageRepository'
import { createMoveRepository } from './repositories/moveRepository'
import { createRuleRepository } from './repositories/ruleRepository'
import { createSettingsRepository } from './repositories/settingsRepository'
import { createSyncRepository } from './repositories/syncRepository'
import { createWideRuleRepository } from './repositories/wideRuleRepository'
import { createAccountService } from './services/accountService'
import { createAlertService, type Ring } from './services/alertService'
import { createAutoSyncService } from './services/autoSyncService'
import { createCleanupService } from './services/cleanupService'
import { createCredentialService, type SecretCipher } from './services/credentialService'
import { createJobQueue } from './services/jobQueue'
import { createSyncService } from './services/syncService'

export interface ContextOptions {
  engine: MailEngine
  cipher: SecretCipher
  onSyncProgress?: (status: SyncStatus) => void
  onCleanupProgress?: (status: CleanupStatus) => void
  /** New email matched a sound alert. */
  onRing?: (ring: Ring) => void
  logger?: { error(message: string, err?: unknown): void }
}

/**
 * Composition root: wires repositories and services around one database handle.
 * Tests build the same context with an in-memory database and an in-process engine.
 */
export function createAppContext(db: Db, options: ContextOptions) {
  const { engine, cipher, onSyncProgress = () => {}, onCleanupProgress = () => {}, onRing = () => {}, logger = console } = options
  const accounts = createAccountRepository(db)
  const folders = createFolderRepository(db)
  const credentials = createCredentialService(accounts, cipher)
  const queue = createJobQueue()
  const alerts = createAlertRepository(db)
  const wideRules = createWideRuleRepository(db)
  const moves = createMoveRepository(db, wideRules)
  const sync = createSyncService({
    accounts,
    folders,
    store: createSyncRepository(db),
    credentials,
    engine,
    queue,
    alerts: createAlertService({ alerts, onRing }),
    onProgress: (status) => {
      onSyncProgress(status)
      if (!isSyncActive(status)) cleanup.afterSync(status)
    },
    logger
  })
  const cleanup = createCleanupService({ accounts, moves, credentials, engine, sync, queue, onProgress: onCleanupProgress, logger })
  const settings = createSettingsRepository(db)
  return {
    repos: {
      settings,
      messages: createMessageRepository(db),
      dashboard: createDashboardRepository(db),
      cleanup: createCleanupRepository(db),
      rules: createRuleRepository(db, moves, wideRules),
      wideRules,
      alerts
    },
    services: {
      sync,
      cleanup,
      autoSync: createAutoSyncService({ settings, accounts, folders, sync, cleanup }),
      accounts: createAccountService({ db, accounts, folders, credentials, engine, sync, cleanup })
    }
  }
}
export type AppContext = ReturnType<typeof createAppContext>
