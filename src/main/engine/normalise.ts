/** Pure conversions from ImapFlow's message objects to RemoteMessage. All input is untrusted. */
import type { FetchMessageObject, MessageAddressObject, MessageStructureObject } from 'imapflow'
import type { Recipient } from '@shared/domain'
import type { RemoteFlags, RemoteMessage } from './types'

const MAX_TEXT = 1000
const MAX_ADDRESS = 320
const MAX_RECIPIENTS = 100

/**
 * One line of displayable text. Control characters and bidirectional overrides are removed:
 * senders use the latter to disguise names and file extensions.
 */
export function cleanText(value: unknown, max = MAX_TEXT): string {
  if (typeof value !== 'string') return ''
  return value
    .slice(0, max * 4)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** An ISO timestamp, or null for missing, unparseable or absurd dates. */
export function toIso(value: unknown): string | null {
  if (!(value instanceof Date) && typeof value !== 'string') return null
  const date = new Date(value)
  const time = date.getTime()
  if (Number.isNaN(time) || time < 0 || date.getUTCFullYear() > 9999) return null
  return date.toISOString()
}

/** Attachments a person would recognise as one: not inline images, and not signatures. */
export function countAttachments(node: MessageStructureObject | undefined): number | null {
  if (!node) return null
  let count = 0
  const queue: MessageStructureObject[] = [node]
  while (queue.length) {
    const part = queue.pop()!
    const type = (part.type ?? '').toLowerCase()
    if (type.startsWith('multipart/')) {
      queue.push(...(part.childNodes ?? []))
      continue
    }
    if (/^application\/(pgp-signature|(x-)?pkcs7-signature)$/.test(type)) continue
    const disposition = part.disposition?.toLowerCase()
    const named = Boolean(part.dispositionParameters?.filename || part.parameters?.name)
    // Parts of a forwarded message (message/rfc822) belong to that message, so it counts once.
    if (disposition === 'attachment' || type === 'message/rfc822' || (named && disposition !== 'inline' && !part.id)) count++
  }
  return count
}

const recipients = (kind: Recipient['kind'], list: MessageAddressObject[] | undefined): Recipient[] =>
  (list ?? [])
    .map((a) => ({ kind, name: cleanText(a.name, 200), address: cleanText(a.address, MAX_ADDRESS) }))
    .filter((r) => r.address || r.name)

export function toFlags(msg: Pick<FetchMessageObject, 'uid' | 'flags' | 'emailId'>): RemoteFlags {
  return { uid: msg.uid, isRead: msg.flags?.has('\\Seen') ?? false, isFlagged: msg.flags?.has('\\Flagged') ?? false, emailId: msg.emailId ?? null }
}

/** Newsletters, offers and notifications carry this header so that mail apps can offer to unsubscribe. */
const isList = (headers: Buffer | undefined) => /^list-unsubscribe:\s*\S/im.test(headers?.toString('latin1') ?? '')

export function toRemoteMessage(msg: FetchMessageObject): RemoteMessage {
  const envelope = msg.envelope ?? {}
  const from = envelope.from?.[0] ?? envelope.sender?.[0]
  const sentAt = toIso(envelope.date)
  return {
    ...toFlags(msg),
    messageId: cleanText(envelope.messageId) || null,
    senderName: cleanText(from?.name, 200),
    senderAddress: cleanText(from?.address, MAX_ADDRESS),
    recipients: [...recipients('to', envelope.to), ...recipients('cc', envelope.cc), ...recipients('bcc', envelope.bcc)].slice(0, MAX_RECIPIENTS),
    subject: cleanText(envelope.subject),
    receivedAt: toIso(msg.internalDate) ?? sentAt ?? new Date(0).toISOString(),
    sentAt,
    size: msg.size ?? 0,
    attachmentCount: countAttachments(msg.bodyStructure),
    isList: isList(msg.headers)
  }
}

/** `[1,2,3,7]` → `1:3,7`: keeps commands short when most UIDs are consecutive. */
export function toUidSet(uids: number[]): string {
  const sorted = [...uids].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}:${sorted[j]}`)
    i = j + 1
  }
  return parts.join(',')
}
