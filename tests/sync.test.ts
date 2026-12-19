import { afterEach, describe, expect, it } from 'vitest'
import { isSyncActive } from '../src/shared/domain'
import { messageQuerySchema, senderQuerySchema } from '../src/shared/schemas'
import { createImapEngine } from '../src/main/engine/imapEngine'
import { connectEngine, serveEngine, type Port } from '../src/main/engine/rpc'
import type { MailEngine } from '../src/main/engine/types'
import { generateMessages, rawMessage, startImapServer } from './imapServer.mjs'
import { accountInput, makeContext, until } from './helpers'

/** The engine behind its message protocol, with structured cloning, as in the app but without a process. */
function overRpc(engine: MailEngine): MailEngine {
  const makeEnd = () => {
    let listener: (m: unknown) => void = () => {}
    return { deliver: (m: unknown) => queueMicrotask(() => listener(m)), onMessage: (l: (m: unknown) => void) => void (listener = l) }
  }
  const app = makeEnd()
  const host = makeEnd()
  const port = (mine: typeof app, other: typeof app): Port => ({ send: (m) => other.deliver(structuredClone(m)), onMessage: mine.onMessage })
  serveEngine(engine, port(host, app))
  return connectEngine(port(app, host))
}

const isLogin = (command: string) => command === 'LOGIN' || command.startsWith('AUTHENTICATE')

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function serve(options: Parameters<typeof startImapServer>[0] = {}) {
  const server = await startImapServer(options)
  cleanups.push(() => server.stop())
  return server
}

async function setup(options: Parameters<typeof startImapServer>[0] = {}) {
  const server = await serve(options)
  const engine = overRpc(createImapEngine({ ca: server.ca, flagBatch: 50, messageBatch: 20 }))
  const ctx = makeContext({ engine })
  const security = options?.secure === false ? ('starttls' as const) : ('tls' as const)
  const connection = { host: 'localhost', port: server.port, security, username: server.username, password: server.password }
  const account = await ctx.services.accounts.save(accountInput(connection))
  const folders = await ctx.services.accounts.refreshFolders(account.id)
  const folder = (path: string) => folders.find((f) => f.path === path)!
  const finished = (id: number) => until(() => ctx.services.sync.status().find((s) => s.folderId === id && !isSyncActive(s)))
  const sync = (id = folder('INBOX').id) => {
    ctx.services.sync.start(id)
    return finished(id)
  }
  const messages = (q = {}) => ctx.repos.messages.query(messageQuerySchema.parse({ limit: 500, ...q }))
  const senders = (q = {}) => ctx.repos.messages.senders(senderQuerySchema.parse(q))
  return { ...ctx, server, account, folder, sync, finished, messages, senders, connection }
}

describe('connections', () => {
  it('connects over TLS and reports the folders', async () => {
    const t = await setup({ messages: generateMessages(7) })
    const result = await t.services.accounts.test(t.connection)
    expect(result.folderCount).toBeGreaterThanOrEqual(5)
    expect(t.folder('INBOX')).toMatchObject({ messageCount: 7, selectable: true, localCount: 0 })
    expect(t.folder('Sent').specialUse).toBe('\\Sent')
    expect(t.folder('Archive/2024').depth).toBe(1)
    expect(t.folder('Containers').selectable).toBe(false)
    expect(() => t.services.sync.start(t.folder('Containers').id)).toThrow(/cannot be synchronised/)
  })

  it('upgrades with STARTTLS before logging in', async () => {
    const t = await setup({ secure: false })
    const commands = t.server.commands()
    expect(commands.indexOf('STARTTLS')).toBeGreaterThanOrEqual(0)
    expect(commands.indexOf('STARTTLS')).toBeLessThan(commands.findIndex(isLogin))
  })

  it('never sends the password when the server offers no encryption', async () => {
    const server = await serve({ secure: false, plugins: [] })
    const config = { host: 'localhost', port: server.port, security: 'starttls' as const, username: server.username, password: server.password }
    await expect(createImapEngine({ ca: server.ca }).testConnection(config)).rejects.toThrow()
    expect(server.commands().filter(isLogin)).toEqual([])
  })

  it('explains failures without exposing the password', async () => {
    const server = await serve()
    const config = { host: 'localhost', port: server.port, security: 'tls' as const, username: server.username, password: 'wrong-password-123' }
    const trusting = createImapEngine({ ca: server.ca })
    const auth = (await trusting.testConnection(config).catch((e: unknown) => e)) as Error
    expect(auth).toMatchObject({ kind: 'auth' })
    expect(JSON.stringify([auth, auth.message, auth.stack])).not.toContain('wrong-password-123')

    // Without the test certificate, the self-signed server must be refused before any login.
    const logins = server.commands().filter(isLogin).length
    await expect(createImapEngine().testConnection(config)).rejects.toMatchObject({ kind: 'tls' })
    expect(server.commands().filter(isLogin)).toHaveLength(logins)

    cleanups.pop()
    await server.stop()
    await expect(trusting.testConnection(config)).rejects.toMatchObject({ kind: 'refused' })
  })
})

describe('synchronisation', () => {
  it('stores metadata in batches and reports progress', async () => {
    const t = await setup({ messages: generateMessages(130) })
    const status = await t.sync()
    expect(status).toMatchObject({ state: 'done', added: 130, updated: 0, removed: 0, skipped: 0, processed: 130, total: 130, error: null })
    expect(t.messages().total).toBe(130)
    expect(new Set(t.progress.map((p) => p.phase))).toEqual(new Set(['connecting', 'checking', 'downloading']))
    const newest = t.messages().rows[0]!
    expect(newest).toMatchObject({ folderPath: 'INBOX', accountName: 'Personal', recipients: [{ kind: 'to', address: 'me@example.com' }] })
    expect(newest.subject).toContain('#130')
    expect(newest.size).toBeGreaterThan(0)
    const stored = t.db.prepare(`SELECT uid, uid_validity, message_id FROM messages WHERE id = ?`).get(newest.id)
    expect(stored).toEqual({ uid: expect.any(Number), uid_validity: expect.any(Number), message_id: '<m130@example.com>' })
    const statements = t.messages({ search: 'bank statement' }).rows
    expect(statements.length).toBeGreaterThan(0)
    expect(statements.every((m) => m.attachmentCount === 1)).toBe(true)
  })

  it('does not duplicate messages when repeated, and follows changes on the server', async () => {
    const t = await setup({ messages: generateMessages(60) })
    await t.sync()
    expect(await t.sync()).toMatchObject({ state: 'done', added: 0, updated: 0, removed: 0 })
    expect(t.messages().total).toBe(60)

    const uids = t.server.control.listMessages('INBOX').map((m) => m.uid)
    t.server.control.expungeMessages('INBOX', uids.slice(0, 3))
    t.server.control.setFlags('INBOX', [uids[10]!], ['\\Flagged', '\\Seen'], 'set')
    t.server.control.addMessage('INBOX', { raw: rawMessage({ subject: 'Brand new' }) })
    expect(await t.sync()).toMatchObject({ added: 1, removed: 3, updated: 1 })
    expect(t.messages().total).toBe(58)
    expect(t.messages({ search: 'brand' }).total).toBe(1)
  })

  it('starts the folder again when UIDVALIDITY changes', async () => {
    const t = await setup({ messages: generateMessages(30) })
    await t.sync()
    t.server.control.resetUidValidity('INBOX', { uids: 'shuffle', seed: 1 })
    expect(await t.sync()).toMatchObject({ state: 'done', removed: 30, added: 30 })
    expect(new Set(t.messages().rows.map((m) => m.subject)).size).toBe(30)
  })

  it('empties the local copy of a folder emptied on the server', async () => {
    const t = await setup({ messages: generateMessages(5) })
    await t.sync()
    t.server.control.expungeMessages('INBOX', t.server.control.listMessages('INBOX').map((m) => m.uid))
    expect(await t.sync()).toMatchObject({ state: 'done', removed: 5 })
    expect(t.messages().total).toBe(0)
  })

  it('never changes anything on the server', async () => {
    const t = await setup({ messages: generateMessages(40) })
    const before = JSON.stringify(t.server.control.listMessages('INBOX'))
    await t.sync()
    await t.sync()
    expect(JSON.stringify(t.server.control.listMessages('INBOX'))).toBe(before)
    const readOnly = ['CAPABILITY', 'ID', 'LOGIN', 'NAMESPACE', 'ENABLE', 'LIST', 'LSUB', 'STATUS', 'EXAMINE', 'UID FETCH', 'NOOP', 'LOGOUT']
    expect(t.server.commands().filter((c) => !readOnly.includes(c) && !isLogin(c))).toEqual([])
    expect(t.server.commands()).toContain('EXAMINE')
  })

  it('keeps what it has when cancelled, and completes the rest next time', async () => {
    const t = await setup({ messages: generateMessages(100) })
    // Slow the downloads so that cancelling lands in the middle.
    const [slow] = t.server.script.add([{ on: 'command', command: 'UID FETCH', match: /ENVELOPE/, delay: 60, run: true }])
    const id = t.folder('INBOX').id
    t.services.sync.start(id)
    await until(() => t.messages().total > 0)
    t.services.sync.cancel(id)
    expect(await t.finished(id)).toMatchObject({ state: 'cancelled', error: null })
    const partial = t.messages().total
    expect(partial).toBeLessThan(100)
    expect(t.services.accounts.listFolders(t.account.id).find((f) => f.id === id)!.lastSyncedAt).toBeNull()
    slow!.remove()
    expect(await t.sync()).toMatchObject({ state: 'done', added: 100 - partial, removed: 0 })
    expect(t.messages().total).toBe(100)
  })

  it('reports a dropped connection and keeps stored messages', async () => {
    const t = await setup({ messages: generateMessages(60) })
    t.server.script.add([{ on: 'command', command: 'UID FETCH', match: /ENVELOPE/, nth: 2, times: 1, send: '', close: true }])
    const status = await t.sync()
    expect(status.state).toBe('error')
    expect(status.error).toMatch(/closed unexpectedly/)
    expect(t.messages().total).toBe(20)
    expect(await t.sync()).toMatchObject({ state: 'done', added: 40, removed: 0 })
  })

  it('skips a message the server cannot describe instead of failing the folder', async () => {
    const t = await setup({ messages: generateMessages(30) })
    const bad = t.server.control.listMessages('INBOX')[15]!.uid
    t.server.script.add([
      { on: 'command', command: 'UID FETCH', match: new RegExp(`UID FETCH (${bad}|\\d+:\\d+) .*ENVELOPE`), send: '$TAG NO [SERVERBUG] Broken message\r\n' }
    ])
    expect(await t.sync()).toMatchObject({ state: 'done', added: 29, skipped: 1 })
    expect(t.messages().total).toBe(29)
  })

  it('runs folders one after another and ignores a repeated request', async () => {
    const t = await setup({ messages: generateMessages(30) })
    t.server.control.addMessage('Sent', { raw: rawMessage({ from: 'Me <me@example.com>' }) })
    const inbox = t.folder('INBOX').id
    const sent = t.folder('Sent').id
    t.services.sync.start(inbox)
    t.services.sync.start(sent)
    t.services.sync.start(inbox)
    await Promise.all([t.finished(inbox), t.finished(sent)])
    expect(t.progress.filter((p) => p.state === 'running' && p.phase === 'connecting').map((p) => p.folderId)).toEqual([inbox, sent])
    expect(t.messages({ folderId: sent }).total).toBe(1)
    expect(t.messages({ accountId: t.account.id }).total).toBe(31)
  })

  it('stops synchronising an account that is removed', async () => {
    const t = await setup({ messages: generateMessages(100) })
    t.server.script.add([{ on: 'command', command: 'UID FETCH', match: /ENVELOPE/, delay: 60, run: true }])
    t.services.sync.start(t.folder('INBOX').id)
    await until(() => t.messages().total > 0)
    await t.services.accounts.delete(t.account.id)
    for (const table of ['accounts', 'account_credentials', 'folders', 'messages']) {
      expect(t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
    }
    expect(t.services.sync.status()).toEqual([])
  })

  it('keeps folders that vanish from the server only while they hold messages', async () => {
    const t = await setup()
    t.server.control.addMessage('Archive/2024', { raw: rawMessage() })
    await t.sync(t.folder('Archive/2024').id)
    t.server.control.deleteMailbox('Archive/2024')
    t.server.control.deleteMailbox('Sent')
    const after = await t.services.accounts.refreshFolders(t.account.id)
    expect(after.find((f) => f.path === 'Sent')).toBeUndefined()
    expect(after.find((f) => f.path === 'Archive/2024')).toMatchObject({ onServer: false, localCount: 1 })
  })

  describe('on Gmail, where folders are labels', () => {
    const gmail = ['ID', 'SPECIAL-USE', 'NAMESPACE', 'UIDPLUS', 'X-GM-EXT-1']
    const labelled = async () => {
      const t = await setup({ messages: generateMessages(30), plugins: gmail })
      const uids = t.server.control.listMessages('INBOX').map((m) => m.uid)
      t.server.control.copyMessages('INBOX', uids.slice(0, 10), 'Archive')
      return { ...t, uids }
    }

    it('counts a message with two labels once, but shows it in both folders', async () => {
      const t = await labelled()
      await t.sync()
      await t.sync(t.folder('Archive').id)
      expect(t.messages().total).toBe(30)
      expect(t.messages({ folderId: t.folder('INBOX').id }).total).toBe(30)
      expect(t.messages({ folderId: t.folder('Archive').id }).total).toBe(10)
      expect(t.senders().rows.reduce((n, s) => n + s.messageCount, 0)).toBe(30)
      expect(t.repos.dashboard.summary()).toMatchObject({ messageCount: 30, accounts: [{ syncedFolders: 2 }] })
    })

    it('keeps counting a message while any label remains', async () => {
      const t = await labelled()
      await t.sync()
      await t.sync(t.folder('Archive').id)
      t.server.control.expungeMessages('INBOX', t.uids.slice(0, 4))
      expect(await t.sync()).toMatchObject({ removed: 4 })
      expect(t.messages().total).toBe(30)
      t.server.control.expungeMessages('Archive', t.server.control.listMessages('Archive').map((m) => m.uid))
      expect(await t.sync(t.folder('Archive').id)).toMatchObject({ removed: 10 })
      expect(t.messages().total).toBe(26)
    })

    it('adds ids to messages stored before ids were recorded, without downloading them again', async () => {
      const t = await labelled()
      await t.sync()
      await t.sync(t.folder('Archive').id)
      t.db.prepare(`UPDATE messages SET email_id = NULL, is_primary = 1`).run()
      expect(t.messages().total).toBe(40)
      expect(await t.sync()).toMatchObject({ added: 0, updated: 0 })
      expect(await t.sync(t.folder('Archive').id)).toMatchObject({ added: 0, updated: 0 })
      expect(t.messages().total).toBe(30)
    })
  })

  it('counts real copies on other servers separately', async () => {
    const t = await setup({ messages: generateMessages(5) })
    t.server.control.copyMessages('INBOX', t.server.control.listMessages('INBOX').map((m) => m.uid), 'Archive')
    await t.sync()
    await t.sync(t.folder('Archive').id)
    expect(t.messages().total).toBe(10)
  })

  it('groups senders by normalised address', async () => {
    const day = (n: number) => new Date(Date.UTC(2025, 0, n))
    const t = await setup({
      messages: [
        { raw: rawMessage({ from: 'Old Name <News@Example.com>' }), internaldate: day(1), flags: ['\\Seen'] },
        { raw: rawMessage({ from: 'New Name <news@example.COM>' }), internaldate: day(3) },
        { raw: rawMessage({ from: 'news@example.com' }), internaldate: day(5) },
        { raw: rawMessage({ from: 'Ann <ann@example.com>', body: 'x'.repeat(50_000) }), internaldate: day(2) }
      ]
    })
    await t.sync()
    const { rows, total } = t.senders()
    expect(total).toBe(2)
    expect(rows[0]).toMatchObject({
      senderKey: 'news@example.com',
      name: 'New Name',
      messageCount: 3,
      unreadCount: 2,
      firstReceivedAt: day(1).toISOString(),
      lastReceivedAt: day(5).toISOString()
    })
    expect(t.senders({ sort: 'size' }).rows[0]!.senderKey).toBe('ann@example.com')
    expect(t.senders({ sort: 'last' }).rows[0]!.senderKey).toBe('news@example.com')
    // Searching by a name used once still totals every message from that sender.
    expect(t.senders({ search: 'old name' }).rows).toMatchObject([{ messageCount: 3 }])
    expect(t.messages({ senderKey: 'news@example.com' }).total).toBe(3)
  })
})
