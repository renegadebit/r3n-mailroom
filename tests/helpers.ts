import type { SyncStatus } from '../src/shared/domain'
import { accountSaveSchema } from '../src/shared/schemas'
import { createAppContext, type AppContext, type ContextOptions } from '../src/main/context'
import { openDatabase, type Db } from '../src/main/db/connection'
import type { MailEngine, RemoteFolder, RemoteMessage } from '../src/main/engine/types'
import type { SecretCipher } from '../src/main/services/credentialService'

/** Reversible stand-in for OS encryption; the real one is covered by the smoke test. */
export const fakeCipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from([...Buffer.from(plain)].map((b) => b ^ 0x5a)),
  decrypt: async (secret) => Buffer.from([...secret].map((b) => b ^ 0x5a)).toString()
}

export const inboxFolder: RemoteFolder = { path: 'INBOX', name: 'INBOX', depth: 0, specialUse: null, selectable: true, messageCount: 1, unreadCount: 1 }

/** An engine with an INBOX and nothing else; tests override what they need. */
export const stubEngine = (over: Partial<MailEngine> = {}): MailEngine => ({
  testConnection: () => Promise.reject(new Error('not expected')),
  listFolders: async () => [inboxFolder],
  syncFolder: () => Promise.reject(new Error('not expected')),
  moveMessages: () => Promise.reject(new Error('not expected')),
  close: () => {},
  ...over
})

/** Fresh, migrated in-memory database with the app's composition root. */
export function makeContext(options: Partial<ContextOptions> = {}): AppContext & { db: Db; progress: SyncStatus[] } {
  const db: Db = openDatabase(':memory:')
  const progress: SyncStatus[] = []
  const ctx = createAppContext(db, { engine: stubEngine(), cipher: fakeCipher, onSyncProgress: (s) => progress.push(s), ...options })
  return { ...ctx, db, progress }
}

export const accountInput = (over: Record<string, unknown> = {}) =>
  accountSaveSchema.parse({
    name: 'Personal',
    email: 'me@example.com',
    host: 'imap.example.com',
    port: 993,
    security: 'tls',
    username: 'me@example.com',
    password: 'hunter2-secret',
    ...over
  })

export const remoteMessage = (uid: number, over: Partial<RemoteMessage> = {}): RemoteMessage => ({
  uid,
  isRead: false,
  isFlagged: false,
  emailId: null,
  messageId: `<${uid}@example.com>`,
  senderName: 'Ann',
  senderAddress: 'ann@example.com',
  recipients: [{ kind: 'to', name: '', address: 'me@example.com' }],
  subject: `Message ${uid}`,
  receivedAt: new Date(Date.UTC(2025, 0, 1) + uid * 60_000).toISOString(),
  sentAt: null,
  size: 1000,
  attachmentCount: 0,
  isList: false,
  ...over
})

/** Wait for a condition instead of a fixed time. */
export async function until<T>(check: () => T | undefined | false, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('Timed out waiting for a condition')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
