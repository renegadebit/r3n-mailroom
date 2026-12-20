import { performance } from 'node:perf_hooks'
import { ImapFlow, type CopyResponseObject, type FetchMessageObject, type FetchQueryObject } from 'imapflow'
import { cancelled, EngineError, toEngineError } from './errors'
import { cleanText, toFlags, toRemoteMessage, toUidSet } from './normalise'
import type { ConnectionConfig, MailEngine, RemoteFlags, RemoteMessage } from './types'

export interface ImapEngineOptions {
  /** Extra trusted certificate, for tests against a local server. Validation is always on. */
  ca?: string
  flagBatch?: number
  messageBatch?: number
  moveBatch?: number
}

const MB = 1024 * 1024
/** Metadata only, never the body. The header is read with PEEK, so nothing here can mark a message as read. */
const METADATA: FetchQueryObject = { uid: true, flags: true, envelope: true, internalDate: true, size: true, bodyStructure: true, headers: ['List-Unsubscribe'] }

/** IMAP over ImapFlow. Only `moveMessages` can change a mailbox; the rest uses LIST, STATUS, EXAMINE and FETCH. */
export function createImapEngine(options: ImapEngineOptions = {}): MailEngine {
  const flagBatch = options.flagBatch ?? 2000
  const messageBatch = options.messageBatch ?? 200
  const moveBatch = options.moveBatch ?? 200
  const open = new Set<ImapFlow>()

  async function withClient<T>(config: ConnectionConfig, run: (client: ImapFlow) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw cancelled()
    const client = new ImapFlow({
      host: config.host,
      port: config.port,
      secure: config.security === 'tls',
      // Without `tls`, the upgrade is required: the password is never sent in the clear.
      ...(config.security === 'starttls' ? { doSTARTTLS: true } : {}),
      auth: { user: config.username, pass: config.password },
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(options.ca ? { ca: options.ca } : {}) },
      logger: false,
      clientInfo: { name: 'R3N Mailroom' },
      disableAutoIdle: true,
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
      socketTimeout: 90_000,
      // Only metadata is fetched, so far smaller limits than the defaults protect against bad servers.
      maxLineLength: 16 * MB,
      maxLiteralSize: 8 * MB,
      maxResponseSize: 32 * MB
    })
    // The same failure also rejects the pending command; without a listener it would be fatal.
    let connectionError: unknown
    client.on('error', (err) => (connectionError = err))
    const abort = () => client.close()
    signal?.addEventListener('abort', abort, { once: true })
    open.add(client)
    try {
      await client.connect()
      const result = await run(client)
      await client.logout().catch(() => {})
      return result
    } catch (err) {
      if (signal?.aborted) throw cancelled()
      const mapped = toEngineError(err, config)
      throw mapped.kind === 'closed' && connectionError ? toEngineError(connectionError, config) : mapped
    } finally {
      signal?.removeEventListener('abort', abort)
      open.delete(client)
      client.close()
    }
  }

  /** Fetch one batch. If the server chokes on a message, retry singly so one bad message cannot block a folder. */
  async function fetchBatch(client: ImapFlow, uids: number[], metadata: FetchQueryObject, signal: AbortSignal): Promise<{ messages: RemoteMessage[]; skipped: number }> {
    const collect = async (range: string, query: FetchQueryObject) => {
      const found: FetchMessageObject[] = []
      for await (const msg of client.fetch(range, query, { uid: true })) found.push(msg)
      return found.filter((m) => m.envelope).map(toRemoteMessage)
    }
    try {
      return { messages: await collect(toUidSet(uids), metadata), skipped: 0 }
    } catch (err) {
      if (signal.aborted || !client.usable) throw err
    }
    const messages: RemoteMessage[] = []
    let skipped = 0
    for (const uid of uids) {
      try {
        messages.push(...(await collect(String(uid), metadata)))
      } catch (err) {
        if (signal.aborted || !client.usable) throw err
        skipped++
      }
    }
    return { messages, skipped }
  }

  return {
    testConnection(config) {
      const started = performance.now()
      return withClient(config, async (client) => {
        const folders = await client.list({ listOnly: true })
        return {
          folderCount: folders.length,
          durationMs: Math.round(performance.now() - started)
        }
      })
    },

    listFolders(config) {
      return withClient(config, async (client) => {
        const folders = await client.list({ statusQuery: { messages: true, unseen: true } })
        return folders.map((f) => ({
          path: f.path,
          name: cleanText(f.name, 255) || f.path,
          depth: f.parent.length,
          specialUse: f.specialUse ?? null,
          selectable: !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'),
          messageCount: f.status?.messages ?? null,
          unreadCount: f.status?.unseen ?? null
        }))
      })
    },

    syncFolder(config, path, sink, signal) {
      return withClient(
        config,
        async (client) => {
          const box = await client.mailboxOpen(path, { readOnly: true }).catch((err: unknown) => {
            if (signal.aborted || !client.usable) throw err
            throw new EngineError('folder', `The folder “${cleanText(path, 200)}” could not be opened. Refresh the folder list and try again.`)
          })
          const from = await sink.opened({ uidValidity: Number(box.uidValidity), messageCount: box.exists })

          // Only Gmail's ids mean one message in several folders; OBJECTID ids also match real copies.
          const emailId = client.capabilities.has('X-GM-EXT-1') && !client.capabilities.has('OBJECTID')

          // Pass 1: UIDs and flags of everything, or of what is new. Finds new, changed and removed messages, and
          // anything an earlier interrupted run left out.
          const missing: number[] = []
          if (box.exists > 0 && box.uidNext > from) {
            let batch: RemoteFlags[] = []
            const flush = async () => {
              if (batch.length) for (const uid of await sink.flags(batch)) missing.push(uid)
              batch = []
            }
            for await (const msg of client.fetch(`${from}:*`, { uid: true, flags: true, emailId }, { uid: true })) {
              // `*` is the last message, so a range past the end still returns that one.
              if (msg.uid < from) continue
              batch.push(toFlags(msg))
              if (batch.length >= flagBatch) await flush()
            }
            await flush()
          }
          if (signal.aborted) throw cancelled()
          await sink.flagsComplete(missing.length)

          // Pass 2: details of what is missing, newest first so recent mail shows up early.
          missing.sort((a, b) => b - a)
          for (let i = 0; i < missing.length; i += messageBatch) {
            if (signal.aborted) throw cancelled()
            const { messages, skipped } = await fetchBatch(client, missing.slice(i, i + messageBatch), { ...METADATA, emailId }, signal)
            await sink.messages(messages, skipped)
          }
        },
        signal
      )
    },

    moveMessages(config, { from, to, uidValidity, uids, leaveFlagged, onlyIfRead }, sink, signal) {
      if (signal.aborted) return Promise.reject(cancelled())
      // The signal is only checked between batches: cutting the connection during a MOVE would
      // leave it unknown whether the batch moved.
      return withClient(config, async (client) => {
        // Without MOVE, ImapFlow would copy, mark as deleted and expunge.
        if (!client.capabilities.has('MOVE')) throw new EngineError('folder', 'This mail server does not support moving email safely, so nothing was moved.')
        const box = await client.mailboxOpen(from).catch((err: unknown) => {
          if (!client.usable) throw err
          throw new EngineError('folder', `The folder “${cleanText(from, 200)}” could not be opened. Refresh the folder list and try again.`)
        })
        if (Number(box.uidValidity) !== uidValidity) throw new EngineError('folder', `The server has renumbered “${cleanText(from, 200)}”. Synchronise it, then try again.`)

        const needRead = new Set(onlyIfRead)
        for (let i = 0; i < uids.length; i += moveBatch) {
          if (signal.aborted) throw cancelled()
          const batch = uids.slice(i, i + moveBatch)
          const present = new Map<number, RemoteFlags>()
          for await (const msg of client.fetch(toUidSet(batch), { uid: true, flags: true }, { uid: true })) present.set(msg.uid, toFlags(msg))
          const missing = batch.filter((uid) => !present.has(uid))
          const flagged = leaveFlagged ? batch.filter((uid) => present.get(uid)?.isFlagged) : []
          const unread = batch.filter((uid) => needRead.has(uid) && present.get(uid)?.isRead === false && !flagged.includes(uid))
          const wanted = batch.filter((uid) => present.has(uid) && !flagged.includes(uid) && !unread.includes(uid))
          let result: CopyResponseObject | undefined
          if (wanted.length) {
            const answer = await client.messageMove(toUidSet(wanted), to, { uid: true })
            if (!answer) throw new EngineError('folder', `The server refused to move email to “${cleanText(to, 200)}”. Synchronise the folder before trying again.`)
            result = answer
          }
          await sink.moved({
            moved: wanted.map((uid) => ({ uid, newUid: result?.uidMap?.get(uid) ?? null })),
            newUidValidity: result?.uidValidity === undefined ? null : Number(result.uidValidity),
            flagged,
            unread,
            missing
          })
        }
      })
    },

    close() {
      for (const client of open) client.close()
    }
  }
}
