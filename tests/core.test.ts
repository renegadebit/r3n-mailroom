import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../src/shared/ipc/channels'
import { ipcContract } from '../src/shared/ipc/contract'
import { messageQuerySchema } from '../src/shared/schemas'
import { openDatabase } from '../src/main/db/connection'
import { getSchemaVersion, LATEST_SCHEMA_VERSION, runMigrations, SchemaTooNewError } from '../src/main/db/migrate'
import { toEngineError } from '../src/main/engine/errors'
import { cleanText, countAttachments, toIso, toRemoteMessage, toUidSet } from '../src/main/engine/normalise'
import { dispatch, type HandlerMap } from '../src/main/ipc/registry'
import { makeContext } from './helpers'

describe('database', () => {
  it('migrates once and refuses a newer schema', () => {
    const db = openDatabase(':memory:')
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(runMigrations(db)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION })
    db.prepare(`INSERT INTO schema_migrations (version, name) VALUES (999, 'future')`).run()
    expect(() => runMigrations(db)).toThrow(SchemaTooNewError)
  })

  it('includes FTS5, which full-text search will need', () => {
    expect(() => openDatabase(':memory:').exec(`CREATE VIRTUAL TABLE t USING fts5(x)`)).not.toThrow()
  })

  it('remembers settings', () => {
    const { settings } = makeContext().repos
    expect(settings.getAll()).toEqual({ theme: 'system', sidebarCollapsed: false, messagesPerPage: 100, autoSyncMinutes: 15, keepInTray: true, trayExplained: false })
    expect(settings.update({ theme: 'dark' }).theme).toBe('dark')
  })
})

describe('message normalisation', () => {
  it('removes control characters and direction overrides', () => {
    expect(cleanText('a\r\nb\u0000c  d')).toBe('a b c d')
    expect(cleanText('invoice\u202egpj.exe')).toBe('invoicegpj.exe')
    expect(cleanText(undefined)).toBe('')
    expect(cleanText('x'.repeat(5000))).toHaveLength(1000)
  })

  it('accepts only usable dates', () => {
    expect(toIso('2025-01-02T03:04:05Z')).toBe('2025-01-02T03:04:05.000Z')
    for (const bad of ['nonsense', new Date(NaN), new Date(-1), undefined]) expect(toIso(bad)).toBeNull()
  })

  it('counts attachments but not inline images or signatures', () => {
    expect(countAttachments(undefined)).toBeNull()
    expect(
      countAttachments({
        type: 'multipart/mixed',
        childNodes: [
          { type: 'text/plain' },
          { type: 'image/png', id: '<logo>', disposition: 'inline', dispositionParameters: { filename: 'logo.png' } },
          { type: 'application/pdf', disposition: 'attachment' },
          { type: 'application/zip', parameters: { name: 'a.zip' } },
          { type: 'application/pgp-signature', disposition: 'attachment' }
        ]
      })
    ).toBe(2)
  })

  it('copes with an empty envelope', () => {
    expect(toRemoteMessage({ seq: 1, uid: 9, envelope: {} })).toMatchObject({ uid: 9, senderAddress: '', subject: '', sentAt: null, attachmentCount: null })
  })

  it('compresses UID sets', () => {
    expect(toUidSet([7, 3, 2, 1, 9, 10])).toBe('1:3,7,9:10')
  })

  it('maps errors to plain explanations', () => {
    const kind = (e: unknown) => toEngineError(e, { host: 'imap.example.com', port: 993 }).kind
    expect(kind({ code: 'ENOTFOUND' })).toBe('dns')
    expect(kind({ code: 'CONNECT_TIMEOUT' })).toBe('timeout')
    expect(kind({ code: 'CERT_HAS_EXPIRED' })).toBe('tls')
    expect(kind({ code: 'ERR_SSL_WRONG_VERSION_NUMBER' })).toBe('tls')
    expect(kind(null)).toBe('unknown')
  })
})

describe('IPC', () => {
  const handlers = {
    'settings:get': () => {
      throw new Error('SELECT secret FROM C:\\path')
    }
  } as unknown as HandlerMap
  const quiet = { error: () => {} }

  it('has a contract for every channel', () => {
    expect(Object.keys(ipcContract).sort()).toEqual([...IPC_CHANNELS].sort())
  })

  it('validates input and hides internal errors', async () => {
    expect(await dispatch(handlers, 'accounts:delete', { id: 'x' }, quiet)).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
    const failed = await dispatch(handlers, 'settings:get', undefined, quiet)
    expect(failed).toMatchObject({ ok: false, error: { code: 'INTERNAL' } })
    expect(JSON.stringify(failed)).not.toContain('SELECT')
  })

  it('treats search text as text, not as SQL or wildcards', () => {
    const { repos } = makeContext()
    for (const search of [`' OR 1=1 --`, '%', '_', '\\']) expect(repos.messages.query(messageQuerySchema.parse({ search })).total).toBe(0)
    expect(messageQuerySchema.safeParse({ sort: 'id; DROP TABLE messages' }).success).toBe(false)
  })
})
