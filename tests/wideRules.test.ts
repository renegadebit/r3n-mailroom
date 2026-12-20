import { describe, expect, it } from 'vitest'
import type { CleanupPart, WideRuleFields } from '../src/shared/domain'
import { cleanupDecideSchema, cleanupQuerySchema, ruleFilterSchema, wideRuleSchema } from '../src/shared/schemas'
import { createSyncRepository } from '../src/main/repositories/syncRepository'
import { rawMessage } from './imapServer.mjs'
import { accountInput, inboxFolder, makeContext, remoteMessage, stubEngine, until } from './helpers'
import { setup } from './serverContext'

const DAY = 86_400_000
const PARTS: CleanupPart[] = ['trash', 'expire', 'archive', 'rule']
const every = ruleFilterSchema.parse({})
const rule = (over: Partial<WideRuleFields>): WideRuleFields => ({ action: 'trash', listsOnly: false, readOnly: false, olderThanDays: null, largerThanMb: null, ...over })

interface Mail {
  days?: number
  flags?: string[]
  list?: boolean
}
const mail = (sender: string, count: number, { days = 100, flags = [], list = true }: Mail = {}) =>
  Array.from({ length: count }, (_, i) => ({
    raw: rawMessage({ from: `<${sender}>`, subject: `${sender} ${i}`, unsubscribe: list ? '<https://x.example/leave>' : undefined }),
    flags,
    internaldate: new Date(Date.now() - days * DAY + i * 1000)
  }))

async function ready(messages: ReturnType<typeof mail>) {
  const t = await setup({ messages })
  await t.sync()
  const { cleanup } = t.services
  const ended = () => until(() => (cleanup.status()?.state !== 'running' ? cleanup.status() : undefined))
  const run = (actions = PARTS) => {
    const { asOf, token } = cleanup.plan(actions)
    cleanup.start({ actions, asOf, token, limit: null })
    return ended()
  }
  const decide = (key: string, decision: 'keep' | 'protect' | 'trash' | 'archive') => {
    const i = cleanupDecideSchema.parse({ filter: {}, key, decision })
    t.repos.cleanup.decide(i.filter, i.key, i.decision)
  }
  const wide = () => t.repos.rules.list(every).wide
  const count = (path: string) => t.server.control.listMessages(path).length
  const bySender = () => t.senders().rows.map((s) => `${s.senderKey} ${s.messageCount}`).sort()
  return { ...t, cleanup, run, ended, decide, wide, count, bySender, save: (over: Partial<WideRuleFields>, id: number | null = null) => t.repos.wideRules.save(id, rule(over)) }
}

describe('mailing lists', () => {
  const lists = (t: Awaited<ReturnType<typeof ready>>, q = {}) => t.repos.cleanup.list(cleanupQuerySchema.parse({ preset: 'lists', ...q }))

  it('are recognised from their header, without marking anything read', async () => {
    const t = await ready([...mail('news@x.example', 3), ...mail('ann@y.example', 2, { list: false })])
    expect(lists(t)).toMatchObject({ total: 1, unlabelledCount: 0, rows: [{ key: 'news@x.example', isList: true, messageCount: 3 }] })
    expect(t.server.control.listMessages('INBOX').some((m) => [...m.flags].includes('\\Seen'))).toBe(false)
  })

  it('are found among messages stored earlier by the next full synchronisation, once', async () => {
    const t = await ready([...mail('news@x.example', 30), ...mail('ann@y.example', 2, { list: false })])
    t.db.exec(`UPDATE messages SET is_list = NULL`)
    expect(lists(t)).toMatchObject({ total: 0, unlabelledCount: 32 })
    expect(await t.sync()).toMatchObject({ state: 'done', added: 0, updated: 0, removed: 0 })
    expect(lists(t)).toMatchObject({ total: 1, unlabelledCount: 0 })
    expect(await t.sync()).toMatchObject({ total: 0 })
  })

  it('never offer a company whose other addresses send ordinary email', async () => {
    const t = await ready([...mail('news@shop.example', 9), ...mail('orders@shop.example', 1, { list: false }), ...mail('a@only.example', 1), ...mail('b@only.example', 1)])
    expect(lists(t, { groupBy: 'domain' }).rows.map((r) => r.key)).toEqual(['only.example'])
    const filter = cleanupDecideSchema.parse({ filter: { preset: 'lists' }, key: null, decision: 'trash' }).filter
    expect(t.repos.cleanup.decide(filter, null, 'trash').map((d) => d.senderKey).sort()).toEqual(['a@only.example', 'b@only.example', 'news@shop.example'])
  })
})

describe('rules about any sender', () => {
  it('need a condition', () => {
    expect(wideRuleSchema.safeParse(rule({})).success).toBe(false)
    expect(wideRuleSchema.safeParse(rule({ olderThanDays: 0 })).success).toBe(false)
    expect(wideRuleSchema.safeParse(rule({ listsOnly: true })).success).toBe(true)
  })

  it('move only what meets every condition, and never flagged email or decided senders', async () => {
    const t = await ready([
      ...mail('news@x.example', 4),
      ...mail('news@x.example', 2, { days: 10 }),
      ...mail('news@x.example', 1, { flags: ['\\Flagged'] }),
      ...mail('ann@y.example', 3, { list: false }),
      ...mail('safe@z.example', 2),
      ...mail('kept@z.example', 2),
      ...mail('filed@z.example', 2)
    ])
    t.decide('safe@z.example', 'protect')
    t.decide('kept@z.example', 'keep')
    t.decide('filed@z.example', 'archive')
    t.save({ listsOnly: true, olderThanDays: 90 })
    expect(t.cleanup.tryRule(rule({ listsOnly: true, olderThanDays: 90 }))).toMatchObject({ messageCount: 4, senderCount: 1 })
    expect(t.wide()).toMatchObject([{ dueCount: 4, automatic: false }])
    const plan = t.cleanup.plan(['rule'])
    expect(plan).toMatchObject({ messageCount: 4, senders: [{ senderKey: 'news@x.example', action: 'rule', ruleId: plan.rules[0]!.id }] })
    expect(plan.actions[3]).toMatchObject({ action: 'rule', messageCount: 4, flaggedCount: 1 })
    expect(await t.run(['rule'])).toMatchObject({ state: 'done', moved: 4 })
    expect([t.count('Trash'), t.count('Archive')]).toEqual([4, 0])
    expect(t.bySender()).toEqual(['ann@y.example 3', 'filed@z.example 2', 'kept@z.example 2', 'news@x.example 3', 'safe@z.example 2'])
  })

  it('leave alone email that has been marked unread since', async () => {
    const t = await ready(mail('news@x.example', 5, { flags: ['\\Seen'] }))
    t.save({ readOnly: true })
    const [uid] = t.server.control.listMessages('INBOX').map((m) => m.uid)
    t.server.control.setFlags('INBOX', [uid!], [])
    expect(await t.run()).toMatchObject({ state: 'done', processed: 5, moved: 4, unread: 1 })
    expect(t.count('INBOX')).toBe(1)
    expect(t.cleanup.plan(PARTS).messageCount).toBe(0)
  })

  it('give a message to one rule only, the bin first, also when the others are not automatic', async () => {
    const t = await ready([...mail('news@x.example', 3, { flags: ['\\Seen'] }), ...mail('ann@y.example', 2, { flags: ['\\Seen'], list: false })])
    t.save({ action: 'archive', readOnly: true })
    t.save({ listsOnly: true })
    const [bin, archive] = t.wide()
    expect([bin, archive]).toMatchObject([{ action: 'trash', dueCount: 3 }, { action: 'archive', dueCount: 2 }])
    t.repos.wideRules.setAutomatic(archive!.id, true)
    await t.sync()
    expect(await t.ended()).toMatchObject({ automatic: true, moved: 2 })
    expect([t.count('INBOX'), t.count('Archive'), t.count('Trash')]).toEqual([3, 2, 0])
  })

  it('stop being automatic when their email is put back, or when they change', async () => {
    const t = await ready([...mail('news@x.example', 3), ...mail('shop@x.example', 2)])
    t.decide('shop@x.example', 'trash')
    t.repos.rules.setAutomatic(every, null, true)
    t.save({ listsOnly: true })
    const id = t.wide()[0]!.id
    t.repos.wideRules.setAutomatic(id, true)
    t.save({ listsOnly: true }, id)
    expect(t.wide()[0]!.automatic).toBe(true)
    await t.sync()
    expect(await t.ended()).toMatchObject({ automatic: true, moved: 5 })
    t.cleanup.restore(t.cleanup.runs()[0]!.id)
    await until(() => t.messages().total === 5)
    await t.sync()
    await t.sync()
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([5, 0])
    expect(t.wide()).toMatchObject([{ automatic: false, dueCount: 3 }])
    expect(t.repos.rules.list(every).rows).toMatchObject([{ automatic: false }])
    t.repos.wideRules.setAutomatic(id, true)
    t.save({ listsOnly: true, olderThanDays: 5 }, id)
    expect(t.wide()).toMatchObject([{ automatic: false, olderThanDays: 5 }])
  })

  it('count a Gmail message once, though it is in several folders', async () => {
    const all = { ...inboxFolder, path: '[Gmail]/All Mail', specialUse: '\\All' }
    const trash = { ...inboxFolder, path: '[Gmail]/Bin', specialUse: '\\Trash' }
    const t = makeContext({ engine: stubEngine({ listFolders: async () => [inboxFolder, all, trash] }) })
    const { id } = await t.services.accounts.save(accountInput())
    const folders = await t.services.accounts.refreshFolders(id)
    const store = createSyncRepository(t.db)
    const copy = remoteMessage(1, { emailId: 'g1', isRead: true, isList: true, size: 20 * 1024 * 1024 })
    // All Mail first, so that its copy is the counted one and the inbox holds the other.
    for (const path of [all.path, 'INBOX']) store.insertBatch({ accountId: id, folderId: folders.find((f) => f.path === path)!.id, uidValidity: 1 }, [copy])
    t.repos.wideRules.save(null, rule({ action: 'archive', readOnly: true }))
    expect(t.services.cleanup.plan(PARTS).messageCount).toBe(1)
    t.repos.wideRules.save(null, rule({ largerThanMb: 10 }))
    expect(t.services.cleanup.plan(PARTS)).toMatchObject({ messageCount: 1, sample: [{ toPath: trash.path }] })
    expect(t.services.cleanup.tryRule(rule({ largerThanMb: 20 })).messageCount).toBe(0)
  })
})
