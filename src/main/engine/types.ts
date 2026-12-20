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
  /** Sent to a mailing list: it has a List-Unsubscribe header. */
  isList: boolean
}

/**
 * Storage side of a synchronisation. The engine waits for each call to finish before
 * sending more, so a slow disk slows the download rather than filling memory.
 */
export interface SyncSink {
  /** The folder is open. Called once, before anything else. Returns the lowest UID to check: 1 for all. */
  opened(folder: OpenedFolder): Promise<number>
  /** Flags of messages on the server. Returns the UIDs whose details are needed. */
  flags(batch: RemoteFlags[]): Promise<number[]>
  /** Every message from that UID up has now been reported through `flags`. */
  flagsComplete(missing: number): Promise<void>
  /** Details of messages requested by `flags`. `skipped` counts those that could not be read. */
  messages(batch: RemoteMessage[], skipped: number): Promise<void>
}

export interface MoveRequest {
  from: string
  to: string
  /** The UIDs are only valid with this UIDVALIDITY; otherwise nothing is moved. */
  uidValidity: number
  uids: number[]
  /** Skip messages that are flagged on the server at the time of moving. */
  leaveFlagged: boolean
  /** Skip any of these that are unread on the server at the time of moving. */
  onlyIfRead: number[]
}

export interface MovedBatch {
  /** `newUid` is null if the server did not report it. */
  moved: { uid: number; newUid: number | null }[]
  newUidValidity: number | null
  flagged: number[]
  /** Left alone because of `onlyIfRead`. */
  unread: number[]
  missing: number[]
}

export interface MoveSink {
  /** The server has moved these. The engine waits before moving more. */
  moved(batch: MovedBatch): Promise<void>
}

export interface MailEngine {
  testConnection(config: ConnectionConfig): Promise<ConnectionTestResult>
  listFolders(config: ConnectionConfig): Promise<RemoteFolder[]>
  /** Read-only. Rejects with an EngineError of kind `cancelled` when aborted. */
  syncFolder(config: ConnectionConfig, path: string, sink: SyncSink, signal: AbortSignal): Promise<void>
  /**
   * The only method that changes a mailbox. Never deletes: it needs a server with the MOVE
   * extension, where a message is always in one folder or the other. Stops between batches
   * when aborted, rejecting with kind `cancelled`.
   */
  moveMessages(config: ConnectionConfig, request: MoveRequest, sink: MoveSink, signal: AbortSignal): Promise<void>
  close(): void
}
