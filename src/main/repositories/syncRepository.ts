import type { Db } from '../db/connection'
import type { RemoteFlags, RemoteMessage } from '../engine/types'
import { organisationOf } from '../organisation'

/** Groups Senders: the address without surrounding space or letter case. Nothing cleverer, so distinct senders never merge. */
export const normaliseAddress = (address: string): string => address.trim().toLowerCase()

export interface SyncTarget {
  accountId: number
  folderId: number
  uidValidity: number
}

/** Changes to older mail, made elsewhere, show up at least this often. */
const FULL_SYNC_HOURS = 24

/**
 * Write side of a synchronisation. Only one folder is synchronised at a time, so one
 * temporary table of the UIDs seen on the server is enough.
 */
export function createSyncRepository(db: Db) {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS sync_seen (uid INTEGER PRIMARY KEY)`)
  const clearSeen = db.prepare(`DELETE FROM sync_seen`)
  const addSeen = db.prepare<[number]>(`INSERT OR IGNORE INTO sync_seen (uid) VALUES (?)`)
  const checkpoint = db.prepare<[number, number], number>(
    `SELECT checked_uid FROM folders WHERE id = ? AND uid_validity = ? AND checked_uid IS NOT NULL
       AND full_synced_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${FULL_SYNC_HOURS} hours')`
  ).pluck()
  const forgetCheckpoint = db.prepare(`UPDATE folders SET checked_uid = NULL, full_synced_at = NULL WHERE id = ? AND uid_validity IS NOT ?`)
  const setOpened = db.prepare(`UPDATE folders SET uid_validity = ?, message_count = ? WHERE id = ?`)
  const deleteStale = db.prepare(`DELETE FROM messages WHERE folder_id = ? AND uid_validity <> ?`)
  const findByUid = db.prepare<[number, number, number], { id: number; is_read: number; is_flagged: number; email_id: string | null; is_list: number | null }>(
    `SELECT id, is_read, is_flagged, email_id, is_list FROM messages WHERE folder_id = ? AND uid_validity = ? AND uid = ?`
  )
  const setFlags = db.prepare(`UPDATE messages SET is_read = ?, is_flagged = ? WHERE id = ?`)
  // For messages stored before ids were recorded.
  const setEmailId = db.prepare(
    `UPDATE messages SET email_id = @emailId,
       is_primary = NOT EXISTS (SELECT 1 FROM messages o WHERE o.account_id = @accountId AND o.email_id = @emailId AND o.id <> @id)
     WHERE id = @id`
  )
  const deleteUnseen = db.prepare<[number]>(`DELETE FROM messages WHERE folder_id = ? AND uid NOT IN (SELECT uid FROM sync_seen)`)
  const insert = db.prepare(
    `INSERT INTO messages (account_id, folder_id, uid_validity, uid, message_id, sender_key, sender_name, sender_address, recipients,
                           subject, received_at, sent_at, size, is_read, is_flagged, attachment_count, is_list, email_id, is_primary)
     VALUES (@accountId, @folderId, @uidValidity, @uid, @messageId, @senderKey, @senderName, @senderAddress, @recipients,
             @subject, @receivedAt, @sentAt, @size, @isRead, @isFlagged, @attachmentCount, @isList, @emailId,
             NOT EXISTS (SELECT 1 FROM messages o WHERE o.account_id = @accountId AND o.email_id = @emailId))
     ON CONFLICT (folder_id, uid_validity, uid) DO NOTHING`
  )
  // For messages stored before mailing lists were recognised.
  const setList = db.prepare(`UPDATE messages SET is_list = @isList WHERE folder_id = @folderId AND uid_validity = @uidValidity AND uid = @uid AND is_list IS NULL`)
  const addSender = db.prepare(`INSERT OR IGNORE INTO senders (sender_key, organisation) VALUES (?, ?)`)
  const finish = db.prepare(
    `UPDATE folders SET last_synced_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
       full_synced_at = CASE WHEN @full THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE full_synced_at END,
       checked_uid = MAX(COALESCE(checked_uid, 0), COALESCE((SELECT MAX(uid) FROM sync_seen), 0)),
       unread_count = (SELECT COUNT(*) FROM messages WHERE folder_id = @id AND is_read = 0) WHERE id = @id`
  )

  const beginTx = db.transaction((target: SyncTarget, messageCount: number, newOnly: boolean) => {
    clearSeen.run()
    forgetCheckpoint.run(target.folderId, target.uidValidity)
    const checked = newOnly ? checkpoint.get(target.folderId, target.uidValidity) : undefined
    const removed = deleteStale.run(target.folderId, target.uidValidity).changes
    setOpened.run(target.uidValidity, messageCount, target.folderId)
    return { removed, fromUid: checked === undefined ? 1 : checked + 1 }
  })

  const applyFlagsTx = db.transaction((target: SyncTarget, batch: RemoteFlags[]) => {
    const missing: number[] = []
    let updated = 0
    for (const f of batch) {
      addSeen.run(f.uid)
      const row = findByUid.get(target.folderId, target.uidValidity, f.uid)
      const isRead = f.isRead ? 1 : 0
      const isFlagged = f.isFlagged ? 1 : 0
      if (!row) {
        missing.push(f.uid)
        continue
      }
      if (row.is_list === null) missing.push(f.uid)
      if (f.emailId && !row.email_id) setEmailId.run({ id: row.id, accountId: target.accountId, emailId: f.emailId })
      if (row.is_read !== isRead || row.is_flagged !== isFlagged) {
        setFlags.run(isRead, isFlagged, row.id)
        updated++
      }
    }
    return { missing, updated }
  })

  const insertBatchTx = db.transaction((target: SyncTarget, batch: RemoteMessage[]): RemoteMessage[] => {
    const added: RemoteMessage[] = []
    for (const m of batch) {
      const senderKey = normaliseAddress(m.senderAddress)
      addSender.run(senderKey, organisationOf(senderKey))
      const row = {
        ...m,
        ...target,
        senderKey,
        recipients: JSON.stringify(m.recipients),
        isRead: m.isRead ? 1 : 0,
        isFlagged: m.isFlagged ? 1 : 0,
        isList: m.isList ? 1 : 0
      }
      if (insert.run(row).changes) added.push(m)
      else setList.run(row)
    }
    return added
  })

  return {
    /**
     * `removed` counts local messages dropped because the server renumbered the folder (new
     * UIDVALIDITY). `fromUid` is where to start: 1, unless `newOnly` and a recent full
     * synchronisation make it safe to skip what has been seen.
     */
    begin: (target: SyncTarget, messageCount: number, newOnly = false): { removed: number; fromUid: number } => beginTx(target, messageCount, newOnly),
    /** `missing` are the UIDs whose details are needed. */
    applyFlags: (target: SyncTarget, batch: RemoteFlags[]) => applyFlagsTx(target, batch),
    /** Only call once every UID on the server has been through applyFlags. */
    removeUnseen: (folderId: number): number => deleteUnseen.run(folderId).changes,
    /** Returns those that were not stored yet. */
    insertBatch: (target: SyncTarget, batch: RemoteMessage[]): RemoteMessage[] => insertBatchTx(target, batch),
    finish: (folderId: number, full = true): void => void finish.run({ id: folderId, full: full ? 1 : 0 })
  }
}
export type SyncRepository = ReturnType<typeof createSyncRepository>
