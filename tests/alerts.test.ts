import { describe, expect, it } from 'vitest'
import { alertSaveSchema } from '../src/shared/schemas'
import type { RemoteMessage } from '../src/main/engine/types'
import { createAlertService, type Ring } from '../src/main/services/alertService'
import { toastXml } from '../src/main/toastXml'
import { rawMessage } from './imapServer.mjs'
import { remoteMessage, until } from './helpers'
import { setup } from './serverContext'

const alert = (contains: string, over = {}) => ({ contains, sound: 'mail' as const, enabled: true, ...over })

describe('sounds for new email', () => {
  const mail = (subject: string, daysOld = 0) => ({ raw: rawMessage({ subject, from: 'Ann <ann@example.com>' }), internaldate: new Date(Date.now() - daysOld * 86_400_000) })

  it('ring once per synchronisation, for new email only', async () => {
    const rings: Ring[] = []
    const t = await setup({ messages: [mail('Invoice 1')] }, { onRing: (r) => rings.push(r) })
    t.repos.alerts.save(null, alert('paused', { enabled: false }))
    t.repos.alerts.save(null, alert('INVOICE', { sound: 'reminder' }))
    const inbox = t.folder('INBOX').id
    await t.sync()
    expect(rings).toEqual([])

    for (const s of ['Hello', 'Your invoice is ready', 'Paused', 'Re: invoice']) t.server.control.addMessage('INBOX', mail(s))
    t.services.sync.start(inbox, { automatic: true })
    await t.finished(inbox)
    expect(rings).toHaveLength(1)
    expect(rings[0]).toMatchObject({ sound: 'reminder', sender: 'Ann', others: 1 })
    expect(rings[0]!.subject).toMatch(/invoice/i)

    await t.sync()
    t.server.control.addMessage('INBOX', mail('Old invoice, moved back', 3))
    await t.sync()
    expect(rings).toHaveLength(1)
  })

  it('stay silent when binned email is put back', async () => {
    const rings: Ring[] = []
    const t = await setup({ messages: [mail('Invoice', 5)] }, { onRing: (r) => rings.push(r) })
    t.repos.alerts.save(null, alert('invoice'))
    await t.sync()
    t.repos.wideRules.save(null, { action: 'trash', listsOnly: false, readOnly: false, olderThanDays: 1, largerThanMb: null })
    const { asOf, token } = t.services.cleanup.plan(['rule'])
    t.services.cleanup.start({ actions: ['rule'], asOf, token, limit: null })
    await until(() => t.services.cleanup.status()?.state === 'done')
    t.services.cleanup.restore(t.services.cleanup.runs()[0]!.id)
    await until(() => t.messages().total === 1)
    await t.finished(t.folder('INBOX').id)
    expect(rings).toEqual([])
  })

  it('ring once for a Gmail message in several folders, and never for sent or unwanted email', () => {
    const rings: Ring[] = []
    const service = createAlertService({ alerts: { all: () => [{ id: 1, ...alert('hi') }] }, onRing: (r) => rings.push(r) })
    const see = (specialUse: string | null, over: Partial<RemoteMessage>, lastSyncedAt: string | null = new Date().toISOString()) => {
      const run = service.watch({ accountId: 1, specialUse, lastSyncedAt }, 'me@example.com')
      run.added([remoteMessage(1, { subject: 'Oh  Hi there', receivedAt: new Date().toISOString(), ...over })])
      run.ended()
      return rings.length
    }
    expect(see(null, {}, null)).toBe(0)
    expect(see('\\Junk', {})).toBe(0)
    expect(see('\\Sent', {})).toBe(0)
    expect(see('\\All', { senderAddress: 'Me@example.com' })).toBe(0)
    expect(see('\\Inbox', { emailId: 'g1' })).toBe(1)
    expect(see('\\All', { emailId: 'g1' })).toBe(1)
    expect(see('\\Inbox', { emailId: 'g2', senderAddress: 'me@example.com' })).toBe(2)
  })

  it('need some text and a known sound', () => {
    expect(alertSaveSchema.safeParse({ id: null, alert: alert('  ') }).success).toBe(false)
    expect(alertSaveSchema.safeParse({ id: null, alert: alert('x', { sound: 'C:\\evil.wav' }) }).success).toBe(false)
    expect(alertSaveSchema.parse({ id: null, alert: alert(' x ') }).alert.contains).toBe('x')
  })

  it('show subjects as text only', () => {
    const xml = toastXml('Ann & Co', ['</text><audio src="x"/>\u0000\ud800'], 'mail')
    expect(xml).toContain('<text>Ann &amp; Co</text><text>&lt;/text&gt;&lt;audio src=&quot;x&quot;/&gt; \ufffd</text>')
    expect(xml.match(/<audio/g)).toHaveLength(1)
  })
})
