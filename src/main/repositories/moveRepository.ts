import { CLEANUP_PARTS, type CleanupPart, type CleanupPlan, type CleanupRun, type WideRuleFields, type WideRuleTrial } from '@shared/domain'
import type { Db } from '../db/connection'
import type { MovedBatch } from '../engine/types'
import { CLEANUP_FOLDERS } from './cleanupRepository'
import type { WideRuleRepository } from './wideRuleRepository'

/** Messages that go from one folder to another in one go. */
export interface MoveGroup {
  accountId: number
  fromPath: string
  toPath: string
  uidValidity: number
  uids: number[]
  /** Which wider rule moves a UID. Those absent are moved by a decision about their sender. */
  rules: Map<number, number>
  /** UIDs to leave alone if they turn out to be unread. */
  onlyIfRead: number[]
}

interface MoveRow {
  account_id: number
  from_path: string
  to_path: string
  uid_validity: number
  uid: number
  rule_id: number | null
  only_if_read: number
}

const SAMPLE = 10
const MAX_SENDERS = 300

function toGroups(rows: MoveRow[]): MoveGroup[] {
  const groups = new Map<string, MoveGroup>()
  for (const r of rows) {
    const key = JSON.stringify([r.account_id, r.from_path, r.to_path, r.uid_validity])
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { accountId: r.account_id, fromPath: r.from_path, toPath: r.to_path, uidValidity: r.uid_validity, uids: [], rules: new Map(), onlyIfRead: [] }))
    group.uids.push(r.uid)
    if (r.rule_id !== null) group.rules.set(r.uid, r.rule_id)
    if (r.only_if_read) group.onlyIfRead.push(r.uid)
  }
  return [...groups.values()]
}

/** Works out what decisions and wider rules mean for stored messages, and records what was moved. */
export function createMoveRepository(db: Db, wideRules: Pick<WideRuleRepository, 'all'>) {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS cleanup_due (
    id INTEGER PRIMARY KEY, account_id INTEGER, uid_validity INTEGER, uid INTEGER, size INTEGER, sender_key TEXT,
    received_at TEXT, is_flagged INTEGER, part TEXT, keep_days INTEGER, from_path TEXT, to_path TEXT,
    archives INTEGER, rule_id INTEGER, only_if_read INTEGER)`)
  const clearDue = db.prepare(`DELETE FROM cleanup_due`)
  const dest = `dest AS (
      SELECT a.id AS account_id,
        (SELECT path FROM folders WHERE account_id = a.id AND on_server = 1 AND is_selectable = 1 AND special_use = '\\Trash' ORDER BY id LIMIT 1) AS trash,
        (SELECT path FROM folders WHERE account_id = a.id AND on_server = 1 AND is_selectable = 1 AND special_use IN ('\\Archive', '\\All')
         ORDER BY special_use = '\\All', id LIMIT 1) AS archive
      FROM accounts a)`
  // Archiving concerns the inbox only. Everything else counts a Gmail message once, whatever its
  // labels. A message without a usable date is never treated as old.
  const fillDue = db.prepare(`
    INSERT INTO cleanup_due
    WITH ${dest}
    SELECT m.id, m.account_id, m.uid_validity, m.uid, m.size, m.sender_key, m.received_at, m.is_flagged, x.decision, x.keep_days, f.path,
           CASE x.decision WHEN 'archive' THEN d.archive ELSE d.trash END, x.decision = 'archive', NULL, 0
    FROM senders x
    JOIN messages m ON m.sender_key = x.sender_key
    JOIN folders f ON f.id = m.folder_id AND f.on_server = 1
    JOIN dest d ON d.account_id = m.account_id
    WHERE x.decision IN ('trash', 'expire', 'archive') AND ${CLEANUP_FOLDERS}
      AND (@accounts IS NULL OR (x.automatic = 1 AND m.account_id IN (SELECT value FROM json_each(@accounts))))
      AND CASE x.decision
        WHEN 'archive' THEN UPPER(f.path) = 'INBOX'
        WHEN 'trash' THEN m.is_primary = 1
        ELSE m.is_primary = 1 AND m.received_at > '1971' AND m.received_at < strftime('%Y-%m-%dT%H:%M:%fZ', @asOf, '-' || x.keep_days || ' days')
      END`)
  // Wider rules never touch a sender the user has decided about.
  const matching = (select: string) => `
    WITH ${dest}
    SELECT ${select}
    FROM messages m
    JOIN senders x ON x.sender_key = m.sender_key AND x.decision IS NULL
    JOIN folders f ON f.id = m.folder_id AND f.on_server = 1
    JOIN dest d ON d.account_id = m.account_id
    WHERE ${CLEANUP_FOLDERS}
      AND CASE @action WHEN 'archive' THEN UPPER(f.path) = 'INBOX' ELSE m.is_primary = 1 END
      AND (@listsOnly = 0 OR m.is_list = 1) AND (@readOnly = 0 OR m.is_read = 1)
      AND (@before IS NULL OR (m.received_at > '1971' AND m.received_at < @before))
      AND (@minSize IS NULL OR m.size > @minSize)`
  const destination = `CASE @action WHEN 'archive' THEN d.archive ELSE d.trash END`
  const criteria = (r: WideRuleFields, asOf: string) => ({
    action: r.action,
    listsOnly: r.listsOnly ? 1 : 0,
    readOnly: r.readOnly ? 1 : 0,
    before: r.olderThanDays && new Date(Date.parse(asOf) - r.olderThanDays * 86_400_000).toISOString(),
    minSize: r.largerThanMb && r.largerThanMb * 1024 * 1024
  })
  // An earlier rule keeps what it matched. Archiving comes last, and has to look for Gmail's other
  // copies of a message, because it concerns the inbox copy and the bin concerns the counted one.
  const fillWide = db.prepare(`INSERT OR IGNORE INTO cleanup_due ${matching(
    `m.id, m.account_id, m.uid_validity, m.uid, m.size, m.sender_key, m.received_at, m.is_flagged, 'rule', NULL, f.path, ${destination}, @action = 'archive', @ruleId, @readOnly`
  )} AND (@accounts IS NULL OR m.account_id IN (SELECT value FROM json_each(@accounts)))
     AND (@action = 'trash' OR NOT EXISTS (SELECT 1 FROM messages c JOIN cleanup_due e ON e.id = c.id WHERE c.account_id = m.account_id AND c.email_id = m.email_id))`)
  const tryWide = db.prepare<unknown[], WideRuleTrial>(
    `SELECT COUNT(*) AS messageCount, COUNT(DISTINCT sender_key) AS senderCount, COALESCE(SUM(size), 0) AS totalSize
     FROM (${matching(`m.sender_key, m.size, m.is_flagged, ${destination} AS to_path`)}) WHERE is_flagged = 0 AND to_path IS NOT NULL`
  )
  const dropManual = db.prepare(`DELETE FROM cleanup_due WHERE rule_id IN (SELECT id FROM rules WHERE automatic = 0)`)

  /** With `accounts`, only what automatic rules move in those accounts. */
  const fill = db.transaction((asOf: string, accounts: number[] | null = null) => {
    clearDue.run()
    const within = accounts && JSON.stringify(accounts)
    fillDue.run({ asOf, accounts: within })
    for (const rule of wideRules.all()) fillWide.run({ ...criteria(rule, asOf), ruleId: rule.id, accounts: within })
    // Only now, so that an automatic rule leaves alone what the preview gives to another rule.
    if (accounts) dropManual.run()
  })

  const actionTotals = db.prepare<[], { action: CleanupPart; senderCount: number; messageCount: number; totalSize: number; flaggedCount: number; blockedCount: number }>(
    `SELECT part AS action, COUNT(DISTINCT CASE WHEN is_flagged = 0 AND to_path IS NOT NULL THEN sender_key END) AS senderCount,
       SUM(is_flagged = 0 AND to_path IS NOT NULL) AS messageCount,
       SUM(CASE WHEN is_flagged = 0 AND to_path IS NOT NULL THEN size ELSE 0 END) AS totalSize,
       SUM(is_flagged) AS flaggedCount, SUM(is_flagged = 0 AND to_path IS NULL) AS blockedCount
     FROM cleanup_due GROUP BY part`
  )
  const movable = `is_flagged = 0 AND to_path IS NOT NULL AND part IN (SELECT value FROM json_each(@actions))`
  const sum = db.prepare<{ actions: string }, { n: number; ids: number; kinds: number; size: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(id), 0) AS ids,
       COALESCE(SUM(id * (1 + archives)), 0) AS kinds, COALESCE(SUM(size), 0) AS size FROM cleanup_due WHERE ${movable}`
  )
  const senders = db.prepare<{ actions: string }, CleanupPlan['senders'][number]>(
    `SELECT sender_key AS senderKey, part AS action, rule_id AS ruleId, keep_days AS keepDays, COUNT(*) AS messageCount, SUM(size) AS totalSize,
       COALESCE((SELECT sender_name FROM messages n WHERE n.sender_key = d.sender_key AND n.sender_name <> '' ORDER BY n.received_at DESC LIMIT 1), '') AS name
     FROM cleanup_due d WHERE ${movable} GROUP BY sender_key, rule_id ORDER BY messageCount DESC, sender_key LIMIT ${MAX_SENDERS}`
  )
  // The test batch is the start of the same order, so the preview can list it exactly.
  const order = `ORDER BY d.received_at, d.id`
  const sample = db.prepare<{ actions: string }, CleanupPlan['sample'][number]>(
    `SELECT d.id, d.part AS action, d.to_path AS toPath, m.sender_name AS senderName, d.sender_key AS senderKey, m.subject, d.received_at AS receivedAt
     FROM (SELECT * FROM cleanup_due WHERE ${movable}) d JOIN messages m ON m.id = d.id ${order} LIMIT ${SAMPLE}`
  )
  const items = db.prepare<{ actions: string; limit: number }, MoveRow>(
    `SELECT account_id, from_path, to_path, uid_validity, uid, rule_id, only_if_read FROM cleanup_due d WHERE ${movable} ${order} LIMIT @limit`
  )

  const insertRun = db.prepare(`INSERT INTO cleanup_runs (automatic) VALUES (?)`)
  const deleteEmptyRun = db.prepare(`DELETE FROM cleanup_runs WHERE id = @id AND NOT EXISTS (SELECT 1 FROM cleanup_moves WHERE run_id = @id)`)
  const findFolder = db.prepare<[number, string], number>(`SELECT id FROM folders WHERE account_id = ? AND path = ?`).pluck()
  const findMessage = db.prepare<[number, number, number], { id: number; email_id: string | null; size: number; is_read: number; sender_key: string }>(
    `SELECT id, email_id, size, is_read, sender_key FROM messages WHERE folder_id = ? AND uid_validity = ? AND uid = ?`
  )
  const deleteMessage = db.prepare(`DELETE FROM messages WHERE id = ?`)
  const deleteCopies = db.prepare(`DELETE FROM messages WHERE account_id = ? AND email_id = ?`)
  const setFlagged = db.prepare(`UPDATE messages SET is_flagged = 1 WHERE folder_id = ? AND uid_validity = ? AND uid = ?`)
  const setUnread = db.prepare(`UPDATE messages SET is_read = 0 WHERE folder_id = ? AND uid_validity = ? AND uid = ?`)
  const lowerCounts = db.prepare(
    `UPDATE folders SET message_count = MAX(0, message_count - @gone), unread_count = MAX(0, unread_count - @unread) WHERE id = @id`
  )
  const insertMove = db.prepare(
    `INSERT INTO cleanup_moves (run_id, account_id, from_path, to_path, to_uid_validity, to_uid, size, sender_key, rule_id)
     VALUES (@runId, @accountId, @fromPath, @toPath, @toUidValidity, @toUid, @size, @senderKey, @ruleId)`
  )
  const runs = db.prepare<[], Omit<CleanupRun, 'automatic'> & { automatic: number }>(
    `SELECT r.id, r.started_at AS startedAt, r.automatic, COUNT(*) AS messageCount, SUM(m.size) AS totalSize,
       SUM(m.restored_at IS NOT NULL) AS restoredCount, SUM(m.restored_at IS NULL AND m.to_uid IS NOT NULL) AS restorableCount
     FROM cleanup_runs r JOIN cleanup_moves m ON m.run_id = r.id GROUP BY r.id ORDER BY r.id DESC LIMIT 10`
  )
  // Going back, so the two paths swap.
  const restorable = db.prepare<[number], MoveRow>(
    `SELECT account_id, to_path AS from_path, from_path AS to_path, to_uid_validity AS uid_validity, to_uid AS uid, NULL AS rule_id, 0 AS only_if_read
     FROM cleanup_moves WHERE run_id = ? AND restored_at IS NULL AND to_uid IS NOT NULL AND to_uid_validity IS NOT NULL ORDER BY id`
  )
  // Otherwise the next synchronisation would move the same email again. Moves from before senders
  // were recorded could belong to any rule.
  const stopAutomatic = db.prepare(
    `UPDATE senders SET automatic = 0 WHERE automatic = 1 AND (
       sender_key IN (SELECT sender_key FROM cleanup_moves WHERE run_id = @runId AND rule_id IS NULL)
       OR EXISTS (SELECT 1 FROM cleanup_moves WHERE run_id = @runId AND sender_key IS NULL AND rule_id IS NULL))`
  )
  const stopAutomaticWide = db.prepare(`UPDATE rules SET automatic = 0 WHERE id IN (SELECT rule_id FROM cleanup_moves WHERE run_id = @runId)`)
  const setRestored = db.prepare(
    `UPDATE cleanup_moves SET restored_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE run_id = ? AND account_id = ? AND to_path = ? AND to_uid_validity = ? AND to_uid = ?`
  )

  const recordMovedTx = db.transaction((runId: number, group: MoveGroup, batch: MovedBatch) => {
    // What moved is recorded even if the folder has meanwhile gone from the local list.
    const folderId = findFolder.get(group.accountId, group.fromPath) ?? 0
    // In Gmail's bin a message loses every label, so its copies in other folders are gone too.
    const toTrash = group.toPath === trashPath.get(group.accountId)
    let unread = 0
    const forget = (uid: number) => {
      const row = findMessage.get(folderId, group.uidValidity, uid)
      if (!row) return null
      unread += row.is_read ? 0 : 1
      if (toTrash && row.email_id) deleteCopies.run(group.accountId, row.email_id)
      else deleteMessage.run(row.id)
      return row
    }
    for (const { uid, newUid } of batch.moved) {
      const row = forget(uid)
      insertMove.run({ runId, accountId: group.accountId, fromPath: group.fromPath, toPath: group.toPath, toUidValidity: batch.newUidValidity, toUid: newUid, size: row?.size ?? 0, senderKey: row?.sender_key ?? null, ruleId: group.rules.get(uid) ?? null })
    }
    for (const uid of batch.missing) {
      const row = findMessage.get(folderId, group.uidValidity, uid)
      if (row) deleteMessage.run(row.id)
    }
    for (const uid of batch.flagged) setFlagged.run(folderId, group.uidValidity, uid)
    for (const uid of batch.unread) setUnread.run(folderId, group.uidValidity, uid)
    lowerCounts.run({ id: folderId, gone: batch.moved.length, unread })
  })
  const trashPath = db
    .prepare<[number], string>(`SELECT path FROM folders WHERE account_id = ? AND on_server = 1 AND is_selectable = 1 AND special_use = '\\Trash' ORDER BY id LIMIT 1`)
    .pluck()

  const recordRestoredTx = db.transaction((runId: number, group: MoveGroup, batch: MovedBatch) => {
    for (const { uid } of batch.moved) setRestored.run(runId, group.accountId, group.fromPath, group.uidValidity, uid)
  })

  /** Identifies a set of messages and where they go, so a run can be refused if it would differ from its preview. */
  const tokenFor = (s: { n: number; ids: number; kinds: number }) => `${s.n}:${s.ids}:${s.kinds}`

  return {
    plan(actions: CleanupPart[], asOf: string): CleanupPlan {
      fill(asOf)
      const selected = { actions: JSON.stringify(actions) }
      const found = new Map(actionTotals.all().map((t) => [t.action, t]))
      const total = sum.get(selected)!
      return {
        asOf,
        token: tokenFor(total),
        messageCount: total.n,
        totalSize: total.size,
        actions: CLEANUP_PARTS.map((action) => found.get(action) ?? { action, senderCount: 0, messageCount: 0, totalSize: 0, flaggedCount: 0, blockedCount: 0 }),
        rules: wideRules.all(),
        senders: senders.all(selected),
        sample: sample.all(selected)
      }
    },

    /** The messages of a plan, or null if they are no longer the ones that were previewed. */
    groups(actions: CleanupPart[], asOf: string, token: string, limit: number | null): MoveGroup[] | null {
      fill(asOf)
      const selected = { actions: JSON.stringify(actions) }
      if (tokenFor(sum.get(selected)!) !== token) return null
      return toGroups(items.all({ ...selected, limit: limit ?? -1 }))
    },

    /** What automatic rules move now in these accounts. */
    automaticGroups(accounts: number[]): MoveGroup[] {
      fill(new Date().toISOString(), accounts)
      return toGroups(items.all({ actions: JSON.stringify(CLEANUP_PARTS), limit: -1 }))
    },
    /** What a wider rule would move now, if it were the only one. */
    tryRule: (rule: WideRuleFields): WideRuleTrial => tryWide.get(criteria(rule, new Date().toISOString()))!,
    /** Bring the `cleanup_due` table up to date, for other queries to read. */
    refreshDue: (asOf: string): void => fill(asOf),

    beginRun: (automatic: boolean): number => Number(insertRun.run(automatic ? 1 : 0).lastInsertRowid),
    /** Forget a run that moved nothing. */
    endRun: (id: number): void => void deleteEmptyRun.run({ id }),
    recordMoved: (runId: number, group: MoveGroup, batch: MovedBatch): void => void recordMovedTx(runId, group, batch),
    runs: (): CleanupRun[] => runs.all().map((r) => ({ ...r, automatic: r.automatic === 1 })),
    stopAutomatic(runId: number): void {
      stopAutomatic.run({ runId })
      stopAutomaticWide.run({ runId })
    },
    restorable: (runId: number): MoveGroup[] => toGroups(restorable.all(runId)),
    recordRestored: (runId: number, group: MoveGroup, batch: MovedBatch): void => void recordRestoredTx(runId, group, batch),
    folderId: (accountId: number, path: string): number | undefined => findFolder.get(accountId, path)
  }
}
export type MoveRepository = ReturnType<typeof createMoveRepository>
