import { describe, expect, it } from 'vitest'
import type { CleanupAction, CleanupDecision } from '../src/shared/domain'
import { cleanupDecideSchema } from '../src/shared/schemas'
import { rawMessage } from './imapServer.mjs'
import { until } from './helpers'
import { setup } from './serverContext'

const DAY = 86_400_000
const ALL: CleanupAction[] = ['trash', 'expire', 'archive']
const mail = (sender: string, count: number, daysOld = 100, flags: string[] = []) =>
  Array.from({ length: count }, (_, i) => ({ raw: rawMessage({ from: `<${sender}>`, subject: `${sender} ${i}` }), flags, internaldate: new Date(Date.now() - daysOld * DAY + i * 1000) }))

async function ready(messages: ReturnType<typeof mail>, plugins?: string[]) {
  const t = await setup({ messages, plugins })
  await t.sync()
  const decide = (key: string, decision: CleanupDecision, keepDays: number | null = null) => {
    const i = cleanupDecideSchema.parse({ filter: {}, key, decision, keepDays })
    t.repos.cleanup.decide(i.filter, i.key, i.decision, i.keepDays)
  }
  const { cleanup } = t.services
  const ended = () =>
    until(() => {
      const s = cleanup.status()
      return s && s.state !== 'running' ? s : undefined
    })
  const run = (limit: number | null = null, actions = ALL) => {
    const { asOf, token } = cleanup.plan(actions)
    cleanup.start({ actions, asOf, token, limit })
    return ended()
  }
  const count = (path: string) => t.server.control.listMessages(path).length
  return { ...t, decide, cleanup, run, ended, count }
}

describe('carrying out decisions', () => {
  it('bins only what was decided, with nothing but MOVE, and leaves flagged email alone', async () => {
    const t = await ready([...mail('shop@x.example', 30), ...mail('shop@x.example', 2, 50, ['\\Flagged']), ...mail('ann@y.example', 4), ...mail('bank@z.example', 3)])
    t.decide('shop@x.example', 'trash')
    t.decide('bank@z.example', 'protect')
    const plan = t.cleanup.plan(ALL)
    expect(plan).toMatchObject({ messageCount: 30, senders: [{ senderKey: 'shop@x.example', messageCount: 30 }] })
    expect(plan.actions[0]).toMatchObject({ action: 'trash', messageCount: 30, flaggedCount: 2, blockedCount: 0 })
    expect(await t.run()).toMatchObject({ state: 'done', moved: 30, flagged: 0, missing: 0 })
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([9, 30])
    expect(t.messages().total).toBe(9)
    const writes = t.server.commands().filter((c) => /STORE|EXPUNGE|COPY|DELETE|APPEND|CLOSE|MOVE/.test(c))
    expect(new Set(writes)).toEqual(new Set(['UID MOVE']))
    expect(await t.sync()).toMatchObject({ added: 0, removed: 0 })
  })

  it('bins timed senders only past their days', async () => {
    const t = await ready([...mail('news@x.example', 5, 40), ...mail('news@x.example', 3, 5)])
    t.decide('news@x.example', 'expire', 30)
    expect(await t.run()).toMatchObject({ state: 'done', moved: 5 })
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([3, 5])
    expect(t.cleanup.plan(ALL).messageCount).toBe(0)
  })

  it('archives from the inbox only', async () => {
    const t = await ready(mail('list@x.example', 3))
    t.server.control.addMessage('Archive/2024', mail('list@x.example', 1)[0]!)
    await t.sync(t.folder('Archive/2024').id)
    t.decide('list@x.example', 'archive')
    expect(await t.run()).toMatchObject({ moved: 3 })
    expect([t.count('INBOX'), t.count('Archive'), t.count('Archive/2024')]).toEqual([0, 3, 1])
  })

  it('leaves alone email flagged on the server since the last synchronisation, and skips what is gone', async () => {
    const t = await ready(mail('shop@x.example', 6))
    t.decide('shop@x.example', 'trash')
    const [flagged, gone] = t.server.control.listMessages('INBOX').map((m) => m.uid)
    t.server.control.setFlags('INBOX', [flagged!], ['\\Flagged'])
    t.server.control.expungeMessages('INBOX', [gone!])
    expect(await t.run()).toMatchObject({ state: 'done', moved: 4, flagged: 1, missing: 1 })
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([1, 4])
    expect(t.cleanup.plan(ALL)).toMatchObject({ messageCount: 0, actions: [{ flaggedCount: 1 }, {}, {}] })
  })

  it('moves the previewed test batch, then puts it back', async () => {
    const t = await ready(mail('shop@x.example', 25))
    t.decide('shop@x.example', 'trash')
    const { sample } = t.cleanup.plan(ALL)
    expect(sample).toHaveLength(10)
    expect(await t.run(10)).toMatchObject({ state: 'done', moved: 10 })
    expect(t.count('Trash')).toBe(10)
    const left = new Set(t.messages().rows.map((m) => m.subject))
    expect(sample.filter((m) => left.has(m.subject))).toEqual([])

    const [run] = t.cleanup.runs()
    expect(run).toMatchObject({ messageCount: 10, restorableCount: 10, restoredCount: 0 })
    t.cleanup.restore(run!.id)
    expect(await t.ended()).toMatchObject({ kind: 'restore', state: 'done', moved: 10 })
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([25, 0])
    await until(() => t.messages().total === 25)
    expect(t.cleanup.runs()[0]).toMatchObject({ restorableCount: 0, restoredCount: 10 })
    expect(() => t.cleanup.restore(run!.id)).toThrow('nothing left')
  })

  it('refuses to run when the preview is out of date', async () => {
    const t = await ready([...mail('shop@x.example', 5), ...mail('ann@y.example', 5)])
    t.decide('shop@x.example', 'trash')
    const { asOf, token } = t.cleanup.plan(ALL)
    t.decide('ann@y.example', 'trash')
    expect(() => t.cleanup.start({ actions: ALL, asOf, token, limit: null })).toThrow('changed')
    const later = t.cleanup.plan(ALL)
    t.decide('ann@y.example', 'trash')
    t.repos.cleanup.restore([{ senderKey: 'ann@y.example', decision: 'archive', keepDays: null }])
    expect(() => t.cleanup.start({ actions: ALL, asOf: later.asOf, token: later.token, limit: null })).toThrow('changed')
    expect([t.count('Trash'), t.count('Archive')]).toEqual([0, 0])
  })

  it('moves nothing if the server has renumbered the folder', async () => {
    const t = await ready(mail('shop@x.example', 5))
    t.decide('shop@x.example', 'trash')
    t.server.control.resetUidValidity('INBOX', {})
    const result = await t.run()
    expect(result).toMatchObject({ state: 'error', moved: 0 })
    expect(result.error).toContain('Synchronise')
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([5, 0])
    expect(t.cleanup.runs()).toEqual([])
  })

  it('refuses a server that cannot move safely, or has no bin', async () => {
    const t = await ready(mail('shop@x.example', 5), ['ID', 'SPECIAL-USE', 'NAMESPACE', 'UIDPLUS'])
    t.decide('shop@x.example', 'trash')
    expect(await t.run()).toMatchObject({ state: 'error', moved: 0 })
    expect([t.count('INBOX'), t.count('Trash')]).toEqual([5, 0])
    t.db.prepare(`UPDATE folders SET special_use = NULL WHERE path = 'Trash'`).run()
    expect(t.cleanup.plan(ALL)).toMatchObject({ messageCount: 0, actions: [{ blockedCount: 5 }, {}, {}] })
  })

  it('stops between batches, keeps an accurate record, and can finish later', async () => {
    const t = await ready(mail('shop@x.example', 60))
    t.decide('shop@x.example', 'trash')
    t.server.script.add([{ on: 'command', command: 'UID MOVE', delay: 40, run: true }])
    const { asOf, token } = t.cleanup.plan(ALL)
    t.cleanup.start({ actions: ALL, asOf, token, limit: null })
    expect(() => t.cleanup.assertIdle()).toThrow('being moved')
    await until(() => t.cleanup.status()!.moved > 0)
    t.cleanup.stop()
    const stopped = await t.ended()
    expect(stopped.state).toBe('stopped')
    expect(stopped.moved).toBeLessThan(60)
    expect(t.count('Trash')).toBe(stopped.moved)
    expect(t.messages().total).toBe(60 - stopped.moved)
    expect(await t.run()).toMatchObject({ state: 'done', moved: 60 - stopped.moved })
    expect(t.count('INBOX')).toBe(0)
  })

  it('forgets every label of a Gmail message once it is binned', async () => {
    const t = await ready(mail('shop@x.example', 4), ['ID', 'SPECIAL-USE', 'NAMESPACE', 'UIDPLUS', 'MOVE', 'X-GM-EXT-1'])
    t.server.control.copyMessages('INBOX', t.server.control.listMessages('INBOX').map((m) => m.uid), 'Archive')
    await t.sync(t.folder('Archive').id)
    t.decide('shop@x.example', 'trash')
    expect(t.cleanup.plan(ALL).messageCount).toBe(4)
    expect(await t.run()).toMatchObject({ moved: 4 })
    expect(t.messages().total).toBe(0)
  })
})
