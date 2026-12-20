// A real IMAP server (ImapKit, in memory) with synthetic mail, for the tests and the smoke test.
// Plain JavaScript so scripts/smoke.mjs can use it without a build step.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import imapkit from 'imapkit'

const username = 'me@example.com'
const password = 'correct horse battery staple'

/** The self-signed localhost certificate that ships with ImapKit. */
function testCertificate() {
  let dir = dirname(fileURLToPath(import.meta.resolve('imapkit')))
  for (let i = 0; i < 5; i++, dir = dirname(dir)) {
    try {
      return readFileSync(join(dir, 'cert', 'server.crt'), 'utf8')
    } catch {
      // keep looking further up
    }
  }
  throw new Error('ImapKit certificate not found')
}

/**
 * @param {{ from?: string, to?: string, subject?: string, date?: string, id?: string, body?: string, attachment?: string, unsubscribe?: string }} m
 */
export function rawMessage({ from = 'Ann <ann@example.com>', to = 'me@example.com', subject = 'Hello', date = 'Mon, 02 Jun 2025 10:00:00 +0000', id, body = 'Hi', attachment, unsubscribe } = {}) {
  const head = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${date}`, ...(id ? [`Message-ID: <${id}>`] : []), ...(unsubscribe ? [`List-Unsubscribe: ${unsubscribe}`] : []), 'MIME-Version: 1.0']
  if (!attachment) return [...head, 'Content-Type: text/plain; charset=utf-8', '', body, ''].join('\r\n')
  return [
    ...head, 'Content-Type: multipart/mixed; boundary=b1', '',
    '--b1', 'Content-Type: text/plain', '', body,
    '--b1', `Content-Type: application/pdf; name="${attachment}"`, `Content-Disposition: attachment; filename="${attachment}"`, 'Content-Transfer-Encoding: base64', '', 'JVBERi0=',
    '--b1--', ''
  ].join('\r\n')
}

const SENDERS = [
  ['Weekly Digest', 'digest@news.example', 'This week in review', 30],
  ['Shop Offers', 'offers@shop.example', 'Up to 40% off selected lines', 24],
  ['Build Server', 'ci@builds.example', 'Build finished', 18],
  ['Community Forum', 'noreply@forum.example', 'New replies to your topic', 12],
  ['Online Bank', 'statements@bank.example', 'Your statement is ready', 6],
  ['Ann Carter', 'ann@example.com', 'Re: project notes', 5],
  ['Parcel Tracking', 'updates@parcels.example', 'Your parcel is on its way', 4],
  ['', 'root@server.example', 'Cron output', 1]
]

/** Repeatable synthetic mail, oldest first. */
export function generateMessages(count) {
  const wheel = SENDERS.flatMap((s) => Array(s[3]).fill(s))
  return Array.from({ length: count }, (_, i) => {
    const [name, address, subject] = wheel[(i * 37) % wheel.length]
    const date = new Date(Date.UTC(2025, 0, 1, 8) + i * 17 * 3_600_000)
    return {
      raw: rawMessage({
        from: name ? `${name} <${address}>` : address,
        subject: `${subject} #${i + 1}`,
        date: date.toUTCString().replace('GMT', '+0000'),
        id: `m${i + 1}@example.com`,
        body: 'x'.repeat((i * 911) % 9000),
        attachment: address.startsWith('statements') ? 'statement.pdf' : undefined,
        unsubscribe: /^(digest|offers)@/.test(address) ? `<mailto:leave@${address.split('@')[1]}>` : undefined
      }),
      flags: i % 3 ? ['\\Seen'] : i % 12 ? [] : ['\\Flagged'],
      internaldate: date
    }
  })
}

/** @param {{ messages?: { raw: string, flags?: string[], internaldate?: Date }[], secure?: boolean, plugins?: string[] }} options */
export async function startImapServer({ messages = [], secure = true, plugins = ['ID', 'SPECIAL-USE', 'NAMESPACE', 'UIDPLUS', 'MOVE', 'ENABLE', 'CONDSTORE', ...(secure ? [] : ['STARTTLS'])] } = {}) {
  const server = imapkit({
    plugins,
    users: { [username]: { password } },
    secureConnection: secure,
    journal: true,
    storage: {
      INBOX: {},
      '': {
        separator: '/',
        folders: {
          Archive: { 'special-use': '\\Archive', folders: { 2024: {} } },
          Trash: { 'special-use': '\\Trash' },
          Sent: { 'special-use': '\\Sent' },
          Containers: { flags: ['\\Noselect'], folders: { Inside: {} } }
        }
      }
    }
  })
  const port = await server.start(0, '127.0.0.1')
  for (const m of messages) server.control.addMessage('INBOX', m)
  return {
    port,
    username,
    password,
    ca: testCertificate(),
    control: server.control,
    script: server.script,
    /** Names of every command clients have sent. */
    commands: () => server.control.journal({ type: 'imap' }).map((e) => e.command.toUpperCase()),
    stop: () => server.stop()
  }
}
