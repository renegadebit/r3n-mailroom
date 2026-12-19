import { describe, expect, it } from 'vitest'
import { accountSaveSchema } from '../src/shared/schemas'
import type { ConnectionConfig } from '../src/main/engine/types'
import { accountInput, fakeCipher, makeContext, remoteMessage, stubEngine, until } from './helpers'

describe('accounts', () => {
  it('stores the password only as ciphertext and never returns it', async () => {
    const t = makeContext()
    const account = await t.services.accounts.save(accountInput())
    expect(account).toMatchObject({ name: 'Personal', hasPassword: true })
    expect(JSON.stringify(account)).not.toContain('hunter2')
    expect(t.db.serialize().includes('hunter2')).toBe(false)
  })

  it('refuses to save when the system cannot encrypt', async () => {
    const t = makeContext({ cipher: { ...fakeCipher, isAvailable: async () => false } })
    await expect(t.services.accounts.save(accountInput())).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(t.services.accounts.list()).toEqual([])
  })

  it('keeps the stored password on edit, but not for a different server or username', async () => {
    const tested: ConnectionConfig[] = []
    const engine = stubEngine({
      testConnection: async (config) => {
        tested.push(config)
        return { folderCount: 1, durationMs: 1 }
      }
    })
    const t = makeContext({ engine })
    const { id } = await t.services.accounts.save(accountInput())
    const edit = { ...accountInput({ name: 'Renamed' }), id, password: undefined }
    expect(await t.services.accounts.save(edit)).toMatchObject({ name: 'Renamed', hasPassword: true })

    const connection = { id, host: edit.host, port: edit.port, security: edit.security, username: edit.username }
    await t.services.accounts.test(connection)
    expect(tested).toMatchObject([{ host: 'imap.example.com', password: 'hunter2-secret' }])
    await expect(t.services.accounts.test({ ...connection, host: 'evil.example' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(t.services.accounts.save({ ...edit, host: 'evil.example' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(tested).toHaveLength(1)
  })

  it('drops the local copy when an account moves to another mailbox', async () => {
    const t = makeContext()
    const { id } = await t.services.accounts.save(accountInput())
    const [folder] = await t.services.accounts.refreshFolders(id)
    await t.services.accounts.save({ ...accountInput({ port: 994 }), id })
    expect(t.services.accounts.listFolders(id)).toMatchObject([{ id: folder!.id }])
    await t.services.accounts.save({ ...accountInput({ host: 'other.example.com' }), id })
    expect(t.services.accounts.listFolders(id)).toEqual([])
  })

  it('rejects duplicate names and unusable input', async () => {
    const t = makeContext()
    await t.services.accounts.save(accountInput())
    await expect(t.services.accounts.save(accountInput({ name: 'personal' }))).rejects.toMatchObject({ code: 'CONFLICT' })
    const base = { name: 'A', email: 'a@example.com', host: 'imap.example.com', port: 993, security: 'tls', username: 'a', password: 'p' }
    expect(accountSaveSchema.parse({ ...base, host: ' IMAP.Zoho.EU ' }).host).toBe('imap.zoho.eu')
    const unusable = [
      { host: 'https://imap.example.com' },
      { host: 'imap.example.com:993' },
      { port: 0 },
      { port: 70000 },
      { security: 'none' },
      { email: 'nope' },
      { username: 'a\r\nb' },
      { extra: 1 }
    ]
    for (const bad of unusable) expect(accountSaveSchema.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false)
  })

  it('reports a local storage failure as local, and logs it', async () => {
    const logged: string[] = []
    const engine = stubEngine({
      syncFolder: async (_config, _path, sink) => {
        await sink.opened({ uidValidity: 1, messageCount: 1 })
        await sink.messages([remoteMessage(1, { subject: null as never })], 0)
      }
    })
    const t = makeContext({ engine, logger: { error: (message) => logged.push(message) } })
    const { id } = await t.services.accounts.save(accountInput())
    const [folder] = await t.services.accounts.refreshFolders(id)
    t.services.sync.start(folder!.id)
    const status = await until(() => t.services.sync.status().find((s) => s.state === 'error'))
    expect(status.error).toMatch(/could not be stored/)
    expect(logged).toHaveLength(1)
  })
})
