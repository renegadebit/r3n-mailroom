import type { CleanupAge, CleanupDecision, CleanupPage, CleanupTotal, DecisionRecord } from '@shared/domain'
import type { CleanupAgeQuery, CleanupFilter, CleanupQuery } from '@shared/schemas'
import type { Db } from '../db/connection'

/** Received rather than sent, and not already in the bin or spam. `m` is the messages table. */
export const CLEANUP_FOLDERS = `m.folder_id NOT IN (SELECT id FROM folders WHERE special_use IN ('\\Sent', '\\Drafts', '\\Trash', '\\Junk'))
  AND m.sender_key NOT IN (SELECT LOWER(email) FROM accounts)`

/** Messages not yet checked for being from a mailing list, which a full synchronisation does. */
export const UNLABELLED = `SELECT COUNT(*) FROM messages m JOIN folders f ON f.id = m.folder_id AND f.on_server = 1 WHERE m.is_list IS NULL`

/** Messages the queue is about, each once. Shared with the message list so both always agree. */
export const CLEANUP_SCOPE = `m.is_primary = 1 AND ${CLEANUP_FOLDERS}`

export const groupColumn = (groupBy: CleanupFilter['groupBy']) => (groupBy === 'domain' ? 'organisation' : 'sender_key')

const ORDER: Record<CleanupQuery['sort'], string> = { count: 'messages DESC', size: 'size DESC', recent: 'last DESC' }
const PRESET: Record<CleanupFilter['preset'], string> = {
  all: '',
  few: 'HAVING SUM(s.messages) < 5',
  unread: 'HAVING SUM(s.unread) = SUM(s.messages)',
  // Every address in the group, so deciding for a company cannot take its other email along.
  lists: 'HAVING MIN(s.is_list) = 1'
}

interface GroupRow {
  key: string
  sample: string
  senders: number
  messages: number
  unread: number
  flagged: number
  size: number
  first: string
  last: string
  is_list: number
  keep_days: number | null
  total: number
  all_senders: number
  all_messages: number
  all_flagged: number
  all_size: number
}

export function createCleanupRepository(db: Db) {
  const perSender = `SELECT m.sender_key, COUNT(*) AS messages, SUM(m.is_read = 0) AS unread, SUM(m.is_flagged) AS flagged,
      SUM(m.size) AS size, MIN(m.received_at) AS first, MAX(m.received_at) AS last, COALESCE(AVG(m.is_list) > 0.5, 0) AS is_list
    FROM messages m WHERE ${CLEANUP_SCOPE} GROUP BY m.sender_key`

  const latestName = db
    .prepare<[string], string>(`SELECT sender_name FROM messages WHERE sender_key = ? AND sender_name <> '' ORDER BY received_at DESC LIMIT 1`)
    .pluck()
  const unlabelled = db.prepare<[], number>(UNLABELLED).pluck()
  const totalsStmt = db.prepare<[], CleanupTotal>(
    `WITH s AS (${perSender})
     SELECT x.decision, COUNT(*) AS senderCount, SUM(s.messages) AS messageCount, SUM(s.size) AS totalSize
     FROM s JOIN senders x ON x.sender_key = s.sender_key GROUP BY x.decision`
  )
  const getDecision = db.prepare<[string], { decision: CleanupDecision | null; keepDays: number | null; automatic: number }>(`SELECT decision, keep_days AS keepDays, automatic FROM senders WHERE sender_key = ?`)
  const setDecision = db.prepare(
    `UPDATE senders SET decision = @decision, keep_days = @keepDays, automatic = @automatic, decided_at = CASE WHEN @decision IS NULL THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now') END
     WHERE sender_key = @senderKey`
  )

  /** Everything up to and including the choice of groups; callers add what to select. */
  function matching(f: CleanupFilter) {
    const where = ['x.decision IS ?']
    const params: unknown[] = [f.show === 'undecided' ? null : f.show]
    if (f.search) {
      const pattern = `%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      where.push(`s.sender_key IN (SELECT n.sender_key FROM messages n WHERE n.sender_key LIKE ? ESCAPE '\\' OR n.sender_name LIKE ? ESCAPE '\\')`)
      params.push(pattern, pattern)
    }
    const column = `x.${groupColumn(f.groupBy)}`
    return {
      from: `FROM s JOIN senders x ON x.sender_key = s.sender_key WHERE ${where.join(' AND ')}`,
      group: `GROUP BY ${column} ${PRESET[f.preset]}`,
      column,
      params
    }
  }

  function list(q: CleanupQuery): CleanupPage {
    const { from, group, column, params } = matching(q)
    const rows = db
      .prepare<unknown[], GroupRow>(
        `WITH s AS (${perSender})
         SELECT ${column} AS key, MIN(s.sender_key) AS sample, COUNT(*) AS senders, SUM(s.messages) AS messages, SUM(s.unread) AS unread,
                SUM(s.flagged) AS flagged, SUM(s.size) AS size, MIN(s.first) AS first, MAX(s.last) AS last, MIN(s.is_list) AS is_list,
                CASE WHEN MIN(x.keep_days) = MAX(x.keep_days) THEN MIN(x.keep_days) END AS keep_days,
                COUNT(*) OVER () AS total, SUM(COUNT(*)) OVER () AS all_senders, SUM(SUM(s.messages)) OVER () AS all_messages,
                SUM(SUM(s.flagged)) OVER () AS all_flagged, SUM(SUM(s.size)) OVER () AS all_size
         ${from} ${group}
         ORDER BY ${ORDER[q.sort]}, key LIMIT ?`
      )
      .all(...params, q.limit)
    const first = rows[0]
    return {
      total: first?.total ?? 0,
      unlabelledCount: unlabelled.get()!,
      matching: { senderCount: first?.all_senders ?? 0, messageCount: first?.all_messages ?? 0, flaggedCount: first?.all_flagged ?? 0, totalSize: first?.all_size ?? 0 },
      rows: rows.map((r) => ({
        key: r.key,
        name: latestName.get(r.sample) ?? '',
        senderCount: r.senders,
        messageCount: r.messages,
        unreadCount: r.unread,
        flaggedCount: r.flagged,
        totalSize: r.size,
        firstReceivedAt: r.first,
        lastReceivedAt: r.last,
        isList: r.is_list === 1,
        keepDays: r.keep_days
      }))
    }
  }

  /** Without `automatic`, a rule stays automatic only while it keeps doing the same thing. */
  const apply = db.transaction((entries: (Omit<DecisionRecord, 'automatic'> & { automatic?: boolean })[]): DecisionRecord[] => {
    const previous: DecisionRecord[] = []
    for (const { senderKey, decision, keepDays, automatic } of entries) {
      const before = getDecision.get(senderKey)
      if (!before) continue
      const auto = automatic ?? (before.automatic === 1 && before.decision === decision)
      if (before.decision === decision && before.keepDays === keepDays && (before.automatic === 1) === auto) continue
      previous.push({ senderKey, ...before, automatic: before.automatic === 1 })
      setDecision.run({ senderKey, decision, keepDays, automatic: auto ? 1 : 0 })
    }
    return previous
  })

  return {
    list,
    totals: (): CleanupTotal[] => totalsStmt.all(),

    /** What a timed decision of this many days would already cover in one group. */
    age(q: CleanupAgeQuery, now = Date.now()): CleanupAge {
      const cutoff = new Date(now - q.days * 86_400_000).toISOString()
      return db
        .prepare<unknown[], CleanupAge>(
          `SELECT COUNT(*) AS messageCount, COALESCE(SUM(m.size), 0) AS totalSize FROM messages m
           WHERE ${CLEANUP_SCOPE} AND m.received_at < ?
             AND m.sender_key IN (SELECT sender_key FROM senders WHERE ${groupColumn(q.groupBy)} = ? AND decision IS ?)`
        )
        .get(cutoff, q.key, q.show === 'undecided' ? null : q.show)!
    },

    /**
     * Decide for one group, or with `key` null for every group the filter matches. Only senders
     * currently in the list being shown are touched, so a decision made elsewhere is never
     * overwritten. Returns the earlier decisions, which `restore` accepts.
     */
    decide(filter: CleanupFilter, key: string | null, decision: CleanupDecision | null, keepDays: number | null = null): DecisionRecord[] {
      // One group is chosen by its key alone: the search may match only some of its addresses.
      const f = key === null ? filter : { ...filter, search: '', preset: 'all' as const }
      const { from, group, column, params } = matching(f)
      const only = key === null ? '' : `AND ${column} = ?`
      const senderKeys = db
        .prepare<unknown[], string>(
          key === null
            ? `WITH s AS (${perSender}) SELECT s.sender_key ${from} AND ${column} IN (SELECT ${column} ${from} ${group})`
            : `WITH s AS (${perSender}) SELECT s.sender_key ${from} ${only}`
        )
        .pluck()
        .all(...(key === null ? [...params, ...params] : [...params, key]))
      return apply(senderKeys.map((senderKey) => ({ senderKey, decision, keepDays })))
    },

    restore: (entries: DecisionRecord[]): void => void apply(entries)
  }
}
