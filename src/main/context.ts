import type { SyncStatus } from '@shared/domain'
import type { Db } from './db/connection'
import type { MailEngine } from './engine/types'
import { createAccountRepository } from './repositories/accountRepository'
import { createCleanupRepository } from './repositories/cleanupRepository'
import { createDashboardRepository } from './repositories/dashboardRepository'
import { createFolderRepository } from './repositories/folderRepository'
import { createMessageRepository } from './repositories/messageRepository'
import { createSettingsRepository } from './repositories/settingsRepository'
import { createSyncRepository } from './repositories/syncRepository'
import { createAccountService } from './services/accountService'
import { createCredentialService, type SecretCipher } from './services/credentialService'
import { createSyncService } from './services/syncService'

export interface ContextOptions {
  engine: MailEngine
  cipher: SecretCipher
  onSyncProgress?: (status: SyncStatus) => void
  logger?: { error(message: string, err?: unknown): void }
}

/**
 * Composition root: wires repositories and services around one database handle.
 * Tests build the same context with an in-memory database and an in-process engine.
 */
export function createAppContext(db: Db, options: ContextOptions) {
  const { engine, cipher, onSyncProgress = () => {}, logger = console } = options
  const accounts = createAccountRepository(db)
  const folders = createFolderRepository(db)
  const credentials = createCredentialService(accounts, cipher)
  const sync = createSyncService({ accounts, folders, store: createSyncRepository(db), credentials, engine, onProgress: onSyncProgress, logger })
  return {
    repos: {
      settings: createSettingsRepository(db),
      messages: createMessageRepository(db),
      dashboard: createDashboardRepository(db),
      cleanup: createCleanupRepository(db)
    },
    services: {
      sync,
      accounts: createAccountService({ db, accounts, folders, credentials, engine, sync })
    }
  }
}
export type AppContext = ReturnType<typeof createAppContext>
