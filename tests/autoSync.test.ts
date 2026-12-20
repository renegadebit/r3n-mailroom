import { describe, expect, it, vi } from 'vitest'
import { createAutoSyncService } from '../src/main/services/autoSyncService'
import { cleanupDecideSchema, ruleFilterSchema } from '../src/shared/schemas'
import { generateMessages, rawMessage } from './imapServer.mjs'
import { until } from './helpers'
import { setup } from './serverContext'

const MINUTE = 60_000
const extra = (subject: string, from = 'New <new@x.example>') => ({ raw: rawMessage({ subject, from }) })

async function ready(count = 30) {
  const t = await setup({ messages: generateMessages(count) })
  const inbox = t.folder('INBOX').id
  await t.sync()
  const quick = () => {
    t.services.sync.start(inbox, { automatic: true })
    return t.finished(inbox)
  }
  const add = (...subjects: string[]) => subjects.forEach((s) => t.server.control.addMessage('INBOX', extra(s)))
  const uids = () => t.server.control.listMessages('INBOX').map((m) => m.uid)
  return { ...t, inbox, quick, add, uids }
}

describe('automatic synchronisation', () => {
  it('reads only new mail, and everything once a day', async () => {
    const t = await ready()
    t.add('one', 'two')
    t.server.control.expungeMessages('INBOX', [t.uids()[0]!])
    expect(await t.quick()).toMatchObject({ state: 'done', automatic: true, added: 2, removed: 0 })
    expect(await t.quick()).toMatchObject({ state: 'done', added: 0, updated: 0, removed: 0 })
    t.db.prepare(`UPDATE folders SET full_synced_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(t.inbox)
    expect(await t.quick()).toMatchObject({ added: 0, removed: 1 })
    expect(t.messages().total).toBe(31)
  })

  it('checks everything if the server has renumbered the folder', async () => {
    const t = await ready()
    t.server.control.resetUidValidity('INBOX', {})
    expect(await t.quick()).toMatchObject({ state: 'done', added: 30, removed: 30 })
    expect(t.messages().total).toBe(30)
  })

  it('leaves no gap when an earlier check was interrupted', async () => {
    const t = await ready()
    t.add(...Array.from({ length: 50 }, (_, i) => `late ${i}`))
    t.server.script.add([{ on: 'command', command: 'UID FETCH', match: /ENVELOPE/, nth: 2, times: 1, send: '', close: true }])
    expect((await t.quick()).state).toBe('error')
    expect(t.messages().total).toBe(50)
    expect(await t.quick()).toMatchObject({ state: 'done', added: 30 })
    expect(t.messages().total).toBe(80)
  })

  it('still does a full synchronisation when the user asks during an automatic one', async () => {
    const t = await ready()
    t.server.control.expungeMessages('INBOX', t.uids().slice(0, 3))
    t.services.sync.start(t.inbox, { automatic: true })
    await until(() => t.services.sync.status()[0]!.state === 'running')
    t.services.sync.start(t.inbox)
    await until(() => t.messages().total === 27)
    expect(await t.finished(t.inbox)).toMatchObject({ automatic: false, removed: 3 })
  })

  it('runs at start and then at the chosen interval, for folders synchronised before', async () => {
    const t = await ready()
    const { autoSync } = t.services
    const started = () => t.progress.filter((p) => p.state === 'queued' && p.automatic)
    autoSync.tick(0)
    expect(started().map((p) => p.folderPath)).toEqual(['INBOX'])
    await t.finished(t.inbox)
    autoSync.tick(14 * MINUTE)
    expect(started()).toHaveLength(1)
    autoSync.tick(15 * MINUTE)
    expect(started()).toHaveLength(2)
    // Busy: not lost, only later.
    autoSync.tick(30 * MINUTE)
    expect(started()).toHaveLength(2)
    await t.finished(t.inbox)
    autoSync.tick(30.5 * MINUTE)
    expect(started()).toHaveLength(3)
    await t.finished(t.inbox)
    t.repos.settings.update({ autoSyncMinutes: 0 })
    autoSync.tick(500 * MINUTE)
    expect(started()).toHaveLength(3)
  })

  it('can wait for the network before the first check', () => {
    vi.useFakeTimers()
    try {
      const list = vi.fn(() => [])
      const stub = { settings: { getAll: () => ({ autoSyncMinutes: 15 }) }, accounts: { list }, sync: { status: () => [] }, cleanup: { status: () => null } }
      const make = () => createAutoSyncService(stub as unknown as Parameters<typeof createAutoSyncService>[0])
      const service = make()
      service.start(MINUTE)
      vi.advanceTimersByTime(MINUTE - 1)
      expect(list).toHaveBeenCalledTimes(0)
      vi.advanceTimersByTime(1)
      expect(list).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(15 * MINUTE)
      expect(list).toHaveBeenCalledTimes(2)
      service.stop()
      const stopped = make()
      stopped.start(MINUTE)
      stopped.stop()
      vi.advanceTimersByTime(60 * MINUTE)
      expect(list).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets automatic rules handle new mail', async () => {
    const t = await ready()
    t.add('first')
    await t.quick()
    t.repos.cleanup.decide(cleanupDecideSchema.parse({ filter: {}, key: null, decision: null }).filter, 'new@x.example', 'trash')
    t.repos.rules.setAutomatic(ruleFilterSchema.parse({}), null, true)
    t.add('second')
    await t.quick()
    await until(() => t.services.cleanup.status()?.state === 'done')
    expect(t.server.control.listMessages('Trash')).toHaveLength(2)
  })
})
