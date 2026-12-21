/** The whole application, without its window, connected to a local IMAP server. */
import { afterEach } from 'vitest'
import { isSyncActive } from '../src/shared/domain'
import { messageQuerySchema, senderQuerySchema } from '../src/shared/schemas'
import { createImapEngine } from '../src/main/engine/imapEngine'
import { connectEngine, serveEngine, type Port } from '../src/main/engine/rpc'
import type { MailEngine } from '../src/main/engine/types'
import { startImapServer } from './imapServer.mjs'
import type { ContextOptions } from '../src/main/context'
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

export const isLogin = (command: string) => command === 'LOGIN' || command.startsWith('AUTHENTICATE')

export const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

export async function serve(options: Parameters<typeof startImapServer>[0] = {}) {
  const server = await startImapServer(options)
  cleanups.push(() => server.stop())
  return server
}

export async function setup(options: Parameters<typeof startImapServer>[0] = {}, context: Partial<ContextOptions> = {}) {
  const server = await serve(options)
  const engine = overRpc(createImapEngine({ ca: server.ca, flagBatch: 50, messageBatch: 20, moveBatch: 20 }))
  const ctx = makeContext({ engine, ...context })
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
