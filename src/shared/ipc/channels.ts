/**
 * The complete list of IPC channels. Kept free of runtime dependencies so the
 * sandboxed preload script can import it to enforce an allowlist.
 */
import type { CleanupStatus, SyncStatus } from '../domain'

export const IPC_CHANNELS = [
  'app:getInfo',
  'app:openDataFolder',
  'app:openLogFolder',
  'app:logError',
  'app:getStartup',
  'app:setStartup',
  'settings:get',
  'settings:update',
  'dashboard:summary',
  'accounts:list',
  'accounts:save',
  'accounts:test',
  'accounts:delete',
  'folders:list',
  'folders:refresh',
  'sync:start',
  'sync:cancel',
  'sync:status',
  'messages:list',
  'senders:list',
  'cleanup:list',
  'cleanup:totals',
  'cleanup:age',
  'cleanup:decide',
  'cleanup:restore',
  'cleanup:plan',
  'cleanup:start',
  'cleanup:stop',
  'cleanup:status',
  'cleanup:runs',
  'cleanup:putBack',
  'rules:list',
  'rules:setAutomatic',
  'rules:tryWide',
  'rules:saveWide',
  'rules:deleteWide',
  'rules:setWideAutomatic',
  'alerts:list',
  'alerts:save',
  'alerts:delete',
  'alerts:test'
] as const

export type IpcChannel = (typeof IPC_CHANNELS)[number]

/** Main-to-renderer notifications. The renderer can listen to these and nothing else. */
export interface IpcEvents {
  'sync:progress': SyncStatus
  'cleanup:progress': CleanupStatus
}
export type IpcEventName = keyof IpcEvents
export const IPC_EVENTS: readonly IpcEventName[] = ['sync:progress', 'cleanup:progress']

export interface IpcErrorPayload {
  /** CONNECTION: the mail server could not be reached, refused the login, or failed. */
  code: 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'CONNECTION' | 'INTERNAL'
  message: string
  details?: unknown
}

/** Every handler response is wrapped so errors cross the IPC boundary intact. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorPayload }

/** Name of the API object the preload script exposes on `window`. */
export const BRIDGE_KEY = 'r3n'

export interface BridgeApi {
  invoke(channel: IpcChannel, input?: unknown): Promise<IpcResult<unknown>>
  /** Subscribe to an event; returns the unsubscribe function. */
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEvents[E]) => void): () => void
}
