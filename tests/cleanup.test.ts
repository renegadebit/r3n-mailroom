import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { CleanupDecision } from '../src/shared/domain'
import { cleanupDecideSchema, cleanupQuerySchema, messageQuerySchema } from '../src/shared/schemas'
import { MIGRATIONS, runMigrations } from '../src/main/db/migrate'
import type { RemoteMessage } from '../src/main/engine/types'
import { organisationOf } from '../src/main/organisation'
import { createSyncRepository } from '../src/main/repositories/syncRepository'
import { accountInput, inboxFolder, makeContext, remoteMessage, stubEngine } from './helpers'

const from = (senderAddress: string, count: number, over: Partial<RemoteMessage> = {}) => Array.from({ length: count }, () => ({ senderAddress, senderName: '', ...over }))

async function setup() {
  const folders = [inboxFolder, { ...inboxFolder, path: 'Sent', specialUse: '\\Sent' }, { ...inboxFolder, path: 'Trash', specialUse: '\\Trash' }]
  const t = makeContext({ engine: stubEngine({ listFolders: async () => folders }) })
  const { id } = await t.services.accounts.save(accountInput())
  const stored = await t.services.accounts.refreshFolders(id)
  const store = createSyncRepository(t.db)
  let uid = 0
  const add = (path: string, messages: Partial<RemoteMessage>[]) =>
    store.insertBatch({ accountId: id, folderId: stored.find((f) => f.path === path)!.id, uidValidity: 1 }, messages.map((m) => remoteMessage(++uid, m)))
  add('INBOX', [
    ...from('offers@mail.shop.co.uk', 6),
    ...from('help@shop.co.uk', 2, { isRead: true, isFlagged: true }),
    ...from('ann@gmail.com', 3, { isRead: true, size: 90_000 }),
    ...from('bob@gmail.com', 1),
    ...from('Me@example.com', 4)
  ])
  add('Sent', from('someone@example.org', 5))
  add('Trash', from('binned@example.org', 5))

  const { cleanup } = t.repos
  const list = (q = {}) => cleanup.list(cleanupQuerySchema.parse(q))
  const keys = (q = {}) => list(q).rows.map((r) => r.key)
  const decide = (key: string | null, decision: CleanupDecision | null, filter = {}, keepDays: number | null = null) => {
    const input = cleanupDecideSchema.parse({ filter, key, decision, keepDays })
    return cleanup.decide(input.filter, input.key, input.decision, input.keepDays)
  }
  return { ...t, accountId: id, add, cleanup, list, keys, decide }
}

describe('organisations', () => {
  it('groups by registered domain, but never people at public providers', () => {
    expect(organisationOf('offers@mail.shop.co.uk')).toBe('shop.co.uk')
    expect(organisationOf('a@shop.example')).toBe('shop.example')
    expect(organisationOf('ann@gmail.com')).toBe('ann@gmail.com')
    expect(organisationOf('ann@yahoo.co.uk')).toBe('ann@yahoo.co.uk')
    expect(organisationOf('root@localhost')).toBe('localhost')
    expect(organisationOf('odd')).toBe('odd')
    expect(organisationOf('')).toBe('')
  })
})

describe('cleanup queue', () => {
  it('lists received mail by sender or domain, leaving out own, sent and binned mail', async () => {
    const t = await setup()
    expect(t.keys()).toEqual(['offers@mail.shop.co.uk', 'ann@gmail.com', 'help@shop.co.uk', 'bob@gmail.com'])
    expect(t.keys({ sort: 'size' })[0]).toBe('ann@gmail.com')
    const [shop, ...rest] = t.list({ groupBy: 'domain' }).rows
    expect(shop).toMatchObject({ key: 'shop.co.uk', senderCount: 2, messageCount: 8, unreadCount: 6, flaggedCount: 2 })
    expect(rest.map((r) => r.key)).toEqual(['ann@gmail.com', 'bob@gmail.com'])
  })

  it('filters small and unread senders, and totals every match beyond the page', async () => {
    const t = await setup()
    expect(t.keys({ preset: 'few' })).toEqual(['ann@gmail.com', 'help@shop.co.uk', 'bob@gmail.com'])
    expect(t.keys({ preset: 'unread' })).toEqual(['offers@mail.shop.co.uk', 'bob@gmail.com'])
    expect(t.list({ preset: 'few', limit: 1 })).toMatchObject({ total: 3, matching: { senderCount: 3, messageCount: 6, flaggedCount: 2 } })
  })

  it('moves a sender between lists, and undo puts it back', async () => {
    const t = await setup()
    const previous = t.decide('ann@gmail.com', 'protect')
    expect(previous).toEqual([{ senderKey: 'ann@gmail.com', decision: null, keepDays: null, automatic: false }])
    expect(t.keys()).not.toContain('ann@gmail.com')
    expect(t.keys({ show: 'protect' })).toEqual(['ann@gmail.com'])
    expect(t.cleanup.totals()).toContainEqual({ decision: 'protect', senderCount: 1, messageCount: 3, totalSize: 270_000 })
    t.cleanup.restore(previous)
    expect(t.keys()).toContain('ann@gmail.com')
  })

  it('never overwrites an earlier decision from the review list', async () => {
    const t = await setup()
    t.decide('help@shop.co.uk', 'protect')
    expect(t.decide('shop.co.uk', 'trash', { groupBy: 'domain' })).toEqual([{ senderKey: 'offers@mail.shop.co.uk', decision: null, keepDays: null, automatic: false }])
    t.decide(null, 'trash')
    expect(t.keys({ show: 'protect' })).toEqual(['help@shop.co.uk'])
    expect(t.keys()).toEqual([])
  })

  it('decides for exactly the senders a filter matches', async () => {
    const t = await setup()
    expect(t.decide(null, 'trash', { preset: 'unread' }).map((p) => p.senderKey).sort()).toEqual(['bob@gmail.com', 'offers@mail.shop.co.uk'])
    expect(t.keys()).toEqual(['ann@gmail.com', 'help@shop.co.uk'])
    expect(t.decide(null, 'keep', { search: 'ANN@' })).toHaveLength(1)
    expect(t.keys()).toEqual(['help@shop.co.uk'])
  })

  it('shows exactly the messages a group counts', async () => {
    const t = await setup()
    t.decide('help@shop.co.uk', 'keep')
    for (const groupBy of ['sender', 'domain'] as const) {
      for (const row of t.list({ groupBy }).rows) {
        const query = messageQuerySchema.parse({ cleanup: { show: 'undecided', groupBy, key: row.key } })
        expect(t.repos.messages.query(query).total, row.key).toBe(row.messageCount)
      }
    }
  })

  it('keeps a sender for a number of days, which can be changed and undone', async () => {
    const t = await setup()
    t.decide('bob@gmail.com', 'expire', {}, 30)
    expect(t.list({ show: 'expire' }).rows).toMatchObject([{ key: 'bob@gmail.com', keepDays: 30 }])
    const previous = t.decide('bob@gmail.com', 'expire', { show: 'expire' }, 7)
    expect(previous).toEqual([{ senderKey: 'bob@gmail.com', decision: 'expire', keepDays: 30, automatic: false }])
    expect(t.list({ show: 'expire' }).rows[0]!.keepDays).toBe(7)
    t.cleanup.restore(previous)
    expect(t.list({ show: 'expire' }).rows[0]!.keepDays).toBe(30)
    t.decide('bob@gmail.com', 'keep', { show: 'expire' })
    expect(t.list({ show: 'keep' }).rows[0]!.keepDays).toBeNull()
    expect(() => t.decide('ann@gmail.com', 'expire')).toThrow()
    expect(() => t.decide('ann@gmail.com', 'trash', {}, 30)).toThrow()
  })

  it('counts the messages already past a number of days', async () => {
    const t = await setup()
    const now = Date.parse('2026-06-30T00:00:00.000Z')
    t.add('INBOX', [...from('news@paper.example', 1, { receivedAt: '2026-06-29T00:00:00.000Z', size: 10 }), ...from('news@paper.example', 2, { receivedAt: '2026-05-01T00:00:00.000Z', size: 10 })])
    const age = (days: number) => t.cleanup.age({ show: 'undecided', groupBy: 'sender', key: 'news@paper.example', days }, now)
    expect(age(30)).toEqual({ messageCount: 2, totalSize: 20 })
    expect(age(90)).toEqual({ messageCount: 0, totalSize: 0 })
  })

  it('applies to later messages, and survives removing the account', async () => {
    const t = await setup()
    t.decide('bob@gmail.com', 'trash')
    t.add('INBOX', from('BOB@gmail.com', 2))
    expect(t.keys()).not.toContain('bob@gmail.com')
    expect(t.list({ show: 'trash' }).rows).toMatchObject([{ messageCount: 3 }])
    await t.services.accounts.delete(t.accountId)
    expect(t.db.prepare(`SELECT sender_key, decision FROM senders`).all()).toEqual([{ sender_key: 'bob@gmail.com', decision: 'trash' }])
  })
})

describe('upgrading a Stage 1 database', () => {
  it('keeps every message and prepares its sender', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, MIGRATIONS.slice(0, 1))
    db.exec(`
      INSERT INTO accounts (id, name, email, host, port, security, username) VALUES (1, 'A', 'me@example.com', 'h', 993, 'tls', 'u');
      INSERT INTO folders (id, account_id, path, name) VALUES (1, 1, 'INBOX', 'INBOX');
      INSERT INTO messages (account_id, folder_id, uid_validity, uid, sender_key, sender_name, sender_address, recipients, subject, received_at, size, is_read, is_flagged)
        VALUES (1, 1, 1, 1, 'a@mail.shop.co.uk', 'Shop', 'a@mail.shop.co.uk', '[]', 'x', '2025-01-01T00:00:00.000Z', 5, 0, 0),
               (1, 1, 1, 2, '', '', '', '[]', 'y', '2025-01-02T00:00:00.000Z', 5, 0, 0);`)
    runMigrations(db)
    expect(db.prepare(`SELECT COUNT(*) AS n, SUM(is_primary) AS p FROM messages`).get()).toEqual({ n: 2, p: 2 })
    expect(db.prepare(`SELECT sender_key, organisation, decision FROM senders ORDER BY sender_key`).all()).toEqual([
      { sender_key: '', organisation: '', decision: null },
      { sender_key: 'a@mail.shop.co.uk', organisation: 'shop.co.uk', decision: null }
    ])
  })

  it('keeps decisions made before timed ones existed', () => {
    const db = new Database(':memory:')
    runMigrations(db, MIGRATIONS.slice(0, 3))
    db.exec(`INSERT INTO senders VALUES ('a@x.example', 'x.example', 'trash', '2026-12-19T00:00:00.000Z'), ('b@x.example', 'x.example', NULL, NULL)`)
    runMigrations(db)
    expect(db.prepare(`SELECT sender_key, decision, keep_days, decided_at FROM senders ORDER BY sender_key`).all()).toEqual([
      { sender_key: 'a@x.example', decision: 'trash', keep_days: null, decided_at: '2026-12-19T00:00:00.000Z' },
      { sender_key: 'b@x.example', decision: null, keep_days: null, decided_at: null }
    ])
  })
})
