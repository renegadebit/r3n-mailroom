/**
 * The boundary between the application and whatever talks to mail servers.
 *
 * Everything here is plain, structured-cloneable data, so an implementation can run in this
 * process (tests), in an Electron utility process (the app), or one day as a native module.
 * Engines never touch the database or the UI.
 */
import type { ConnectionSecurity, ConnectionTestResult, Recipient } from '@shared/domain'

export interface ConnectionConfig {
  host: string
  port: number
  security: ConnectionSecurity
  username: string
  password: string
}

export interface RemoteFolder {
  path: string
  name: string
  depth: number
  specialUse: string | null
  selectable: boolean
  messageCount: number | null
  unreadCount: number | null
}

export interface OpenedFolder {
  uidValidity: number
  messageCount: number
}

export interface RemoteFlags {
  uid: number
  isRead: boolean
  isFlagged: boolean
  /** Gmail's id for the message, the same in every folder that shows it. Null on other servers. */
  emailId: string | null
}

export interface RemoteMessage extends RemoteFlags {
  messageId: string | null
  senderName: string
  senderAddress: string
  recipients: Recipient[]
  subject: string
  receivedAt: string
  sentAt: string | null
  size: number
  attachmentCount: number | null
}

/**
 * Storage side of a synchronisation. The engine waits for each call to finish before
 * sending more, so a slow disk slows the download rather than filling memory.
 */
export interface SyncSink {
  /** The folder is open. Called once, before anything else. */
  opened(folder: OpenedFolder): Promise<void>
  /** Flags of messages on the server. Returns the UIDs that are not stored yet. */
  flags(batch: RemoteFlags[]): Promise<number[]>
  /** Every message on the server has now been reported through `flags`. */
  flagsComplete(missing: number): Promise<void>
  /** Details of messages requested by `flags`. `skipped` counts those that could not be read. */
  messages(batch: RemoteMessage[], skipped: number): Promise<void>
}

export interface MailEngine {
  testConnection(config: ConnectionConfig): Promise<ConnectionTestResult>
  listFolders(config: ConnectionConfig): Promise<RemoteFolder[]>
  /** Read-only. Rejects with an EngineError of kind `cancelled` when aborted. */
  syncFolder(config: ConnectionConfig, path: string, sink: SyncSink, signal: AbortSignal): Promise<void>
  close(): void
}
