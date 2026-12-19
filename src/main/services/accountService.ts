import type { Account, ConnectionTestResult, Folder } from '@shared/domain'
import type { AccountSaveInput, AccountTestInput } from '@shared/schemas'
import type { Db } from '../db/connection'
import { EngineError } from '../engine/errors'
import type { ConnectionConfig, MailEngine } from '../engine/types'
import { AppError, notFound, translateDbError } from '../errors'
import type { AccountRepository } from '../repositories/accountRepository'
import type { FolderRepository } from '../repositories/folderRepository'
import type { CleanupService } from './cleanupService'
import type { CredentialService } from './credentialService'
import type { SyncService } from './syncService'

/** Engine failures are expected (wrong password, no network), so they reach the user with their message. */
export function toConnectionError(err: unknown): unknown {
  return err instanceof EngineError ? new AppError('CONNECTION', err.message, { kind: err.kind }) : err
}

interface Deps {
  db: Db
  accounts: AccountRepository
  folders: FolderRepository
  credentials: CredentialService
  engine: MailEngine
  sync: SyncService
  cleanup: Pick<CleanupService, 'assertIdle'>
}

export function createAccountService({ db, accounts, folders, credentials, engine, sync, cleanup }: Deps) {
  const require = (id: number): Account => {
    const account = accounts.get(id)
    if (!account) throw notFound('Account', id)
    return account
  }
  /** A different server or username means a different mailbox. */
  const isSameMailbox = (a: Account, b: { host: string; username: string }) => a.host === b.host && a.username === b.username

  /** The password typed now, or the stored one, which is only ever sent to the server it was saved for. */
  async function passwordFor(input: AccountTestInput): Promise<string> {
    if (input.password !== undefined) return input.password
    if (input.id === undefined) throw new AppError('VALIDATION', 'Enter the password.')
    if (!isSameMailbox(require(input.id), input)) {
      throw new AppError('VALIDATION', 'Enter the password again when changing the server or username.')
    }
    return credentials.read(input.id)
  }

  return {
    list: (): Account[] => accounts.list(),

    async save(input: AccountSaveInput): Promise<Account> {
      const existing = input.id === undefined ? undefined : require(input.id)
      const moved = existing !== undefined && !isSameMailbox(existing, input)
      if (input.password === undefined && (!existing?.hasPassword || moved)) {
        throw new AppError('VALIDATION', existing ? 'Enter the password again when changing the server or username.' : 'Enter the password.')
      }
      const secret = input.password === undefined ? undefined : await credentials.encrypt(input.password)
      if (existing && sync.isActive(existing.id)) throw new AppError('CONFLICT', 'Wait for synchronisation to finish, or cancel it, before editing this account.')
      cleanup.assertIdle()
      try {
        return db.transaction(() => {
          const id = existing?.id ?? accounts.insert(input)
          if (existing) accounts.update(id, input)
          if (secret) accounts.setSecret(id, secret)
          // UIDs of one mailbox mean nothing in another, so the local copy cannot be kept.
          if (moved) accounts.deleteFolders(id)
          return require(id)
        })()
      } catch (err) {
        throw translateDbError(err)
      }
    },

    async test(input: AccountTestInput): Promise<ConnectionTestResult> {
      const { host, port, security, username } = input
      const password = await passwordFor(input)
      try {
        return await engine.testConnection({ host, port, security, username, password })
      } catch (err) {
        throw toConnectionError(err)
      }
    },

    /** Local only: the mailbox on the server is untouched. */
    async delete(id: number): Promise<void> {
      require(id)
      cleanup.assertIdle()
      await sync.stopAccount(id)
      accounts.delete(id)
    },

    listFolders: (accountId: number): Folder[] => {
      require(accountId)
      return folders.list(accountId)
    },

    async refreshFolders(accountId: number): Promise<Folder[]> {
      const { host, port, security, username } = require(accountId)
      const config: ConnectionConfig = { host, port, security, username, password: await credentials.read(accountId) }
      let remote
      try {
        remote = await engine.listFolders(config)
      } catch (err) {
        throw toConnectionError(err)
      }
      // The account may have been removed or pointed elsewhere while the server was answering.
      const current = require(accountId)
      if (!isSameMailbox(current, config)) throw new AppError('CONFLICT', 'The account changed while its folders were being read. Try again.')
      if (remote.length) folders.replaceAll(accountId, remote)
      return folders.list(accountId)
    }
  }
}
