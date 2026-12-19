import type { MessageRow, Page, Recipient, SenderRow } from '@shared/domain'
import type { MessageQuery, MessageSort, SenderQuery, SenderSort } from '@shared/schemas'
import type { Db } from '../db/connection'
import { CLEANUP_SCOPE, groupColumn } from './cleanupRepository'

interface MessageDbRow {
  id: number
  account_id: number
  account_name: string
  folder_id: number
  folder_path: string
  sender_key: string
  sender_name: string
  sender_address: string
  recipients: string
  subject: string
  received_at: string
  sent_at: string | null
  size: number
  is_read: number
  is_flagged: number
  attachment_count: number | null
}

interface SenderDbRow {
  sender_key: string
  message_count: number
  unread_count: number
  total_size: number
  first_received: string
  last_received: string
  total: number
}

const toMessage = (r: MessageDbRow): MessageRow => ({
  id: r.id,
  accountId: r.account_id,
  accountName: r.account_name,
  folderId: r.folder_id,
  folderPath: r.folder_path,
  senderKey: r.sender_key,
  senderName: r.sender_name,
  senderAddress: r.sender_address,
  recipients: JSON.parse(r.recipients) as Recipient[],
  subject: r.subject,
  receivedAt: r.received_at,
  sentAt: r.sent_at,
  size: r.size,
  isRead: r.is_read === 1,
  isFlagged: r.is_flagged === 1,
  attachmentCount: r.attachment_count
})

/** Fixed SQL for each sort, so nothing from a query is ever used as SQL. */
const MESSAGE_ORDER: Record<MessageSort, string> = {
  sender: `CASE WHEN m.sender_name = '' THEN m.sender_address ELSE m.sender_name END COLLATE NOCASE`,
  subject: `m.subject COLLATE NOCASE`,
  received: `m.received_at`,
  account: `a.name`,
  folder: `f.path`,
  size: `m.size`
}
const SENDER_ORDER: Record<SenderSort, string> = {
  sender: `m.sender_key`,
  count: `message_count`,
  unread: `unread_count`,
  size: `total_size`,
  first: `first_received`,
  last: `last_received`
}

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** Read side: lists for the Inbox and Senders screens. */
export function createMessageRepository(db: Db) {
  const latestName = db.prepare<[string], { sender_name: string }>(
    `SELECT sender_name FROM messages WHERE sender_key = ? AND sender_name <> '' ORDER BY received_at DESC LIMIT 1`
  )

  function scope(q: { accountId: number | null; folderId: number | null }) {
    const where: string[] = []
    const params: (string | number | null)[] = []
    if (q.accountId !== null) {
      where.push('m.account_id = ?')
      params.push(q.accountId)
    }
    if (q.folderId !== null) {
      where.push('m.folder_id = ?')
      params.push(q.folderId)
    } else where.push('m.is_primary = 1') // across folders, count each message once
    return { where, params }
  }
  const clause = (where: string[]) => (where.length ? `WHERE ${where.join(' AND ')}` : '')

  function query(q: MessageQuery): Page<MessageRow> {
    const { where, params } = scope(q)
    if (q.senderKey !== null) {
      where.push('m.sender_key = ?')
      params.push(q.senderKey)
    }
    if (q.cleanup) {
      where.push(CLEANUP_SCOPE, `m.sender_key IN (SELECT sender_key FROM senders WHERE ${groupColumn(q.cleanup.groupBy)} = ? AND decision IS ?)`)
      params.push(q.cleanup.key, q.cleanup.show === 'undecided' ? null : q.cleanup.show)
    }
    if (q.unreadOnly) where.push('m.is_read = 0')
    // Every word must appear somewhere. Full-text search can replace this later.
    for (const word of q.search.split(/\s+/).filter(Boolean)) {
      const p = likePattern(word)
      where.push(`(m.subject LIKE ? ESCAPE '\\' OR m.sender_name LIKE ? ESCAPE '\\' OR m.sender_address LIKE ? ESCAPE '\\')`)
      params.push(p, p, p)
    }
    const direction = q.direction === 'asc' ? 'ASC' : 'DESC'
    const total = db.prepare<unknown[], { n: number }>(`SELECT COUNT(*) AS n FROM messages m ${clause(where)}`).get(...params)!.n
    const rows = db
      .prepare<unknown[], MessageDbRow>(
        `SELECT m.*, a.name AS account_name, f.path AS folder_path
         FROM messages m CROSS JOIN accounts a ON a.id = m.account_id CROSS JOIN folders f ON f.id = m.folder_id
         ${clause(where)}
         ORDER BY ${MESSAGE_ORDER[q.sort]} ${direction}, ${q.sort === 'received' ? '' : 'm.received_at DESC, '}m.id ${direction}
         LIMIT ? OFFSET ?`
      )
      .all(...params, q.limit, q.offset)
    return { rows: rows.map(toMessage), total }
  }

  function senders(q: SenderQuery): Page<SenderRow> {
    const { where, params } = scope(q)
    if (q.search) {
      // Match senders by any name they have used, but always total all of their messages.
      where.push(`m.sender_key IN (SELECT s.sender_key FROM messages s WHERE s.sender_key LIKE ? ESCAPE '\\' OR s.sender_name LIKE ? ESCAPE '\\')`)
      params.push(likePattern(q.search), likePattern(q.search))
    }
    const rows = db
      .prepare<unknown[], SenderDbRow>(
        `SELECT m.sender_key, COUNT(*) AS message_count, SUM(m.is_read = 0) AS unread_count, SUM(m.size) AS total_size,
                MIN(m.received_at) AS first_received, MAX(m.received_at) AS last_received, COUNT(*) OVER () AS total
         FROM messages m ${clause(where)}
         GROUP BY m.sender_key
         ORDER BY ${SENDER_ORDER[q.sort]} ${q.direction === 'asc' ? 'ASC' : 'DESC'}, m.sender_key
         LIMIT ? OFFSET ?`
      )
      .all(...params, q.limit, q.offset)
    return {
      total: rows[0]?.total ?? 0,
      rows: rows.map((r) => ({
        senderKey: r.sender_key,
        name: latestName.get(r.sender_key)?.sender_name ?? '',
        messageCount: r.message_count,
        unreadCount: r.unread_count,
        totalSize: r.total_size,
        firstReceivedAt: r.first_received,
        lastReceivedAt: r.last_received
      }))
    }
  }

  return { query, senders }
}
