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

/**
 * Write side of a synchronisation. Only one folder is synchronised at a time, so one
 * temporary table of the UIDs seen on the server is enough.
 */
export function createSyncRepository(db: Db) {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS sync_seen (uid INTEGER PRIMARY KEY)`)
  const clearSeen = db.prepare(`DELETE FROM sync_seen`)
  const addSeen = db.prepare<[number]>(`INSERT OR IGNORE INTO sync_seen (uid) VALUES (?)`)
  const setOpened = db.prepare(`UPDATE folders SET uid_validity = ?, message_count = ? WHERE id = ?`)
  const deleteStale = db.prepare(`DELETE FROM messages WHERE folder_id = ? AND uid_validity <> ?`)
  const findByUid = db.prepare<[number, number, number], { id: number; is_read: number; is_flagged: number; email_id: string | null }>(
    `SELECT id, is_read, is_flagged, email_id FROM messages WHERE folder_id = ? AND uid_validity = ? AND uid = ?`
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
                           subject, received_at, sent_at, size, is_read, is_flagged, attachment_count, email_id, is_primary)
     VALUES (@accountId, @folderId, @uidValidity, @uid, @messageId, @senderKey, @senderName, @senderAddress, @recipients,
             @subject, @receivedAt, @sentAt, @size, @isRead, @isFlagged, @attachmentCount, @emailId,
             NOT EXISTS (SELECT 1 FROM messages o WHERE o.account_id = @accountId AND o.email_id = @emailId))
     ON CONFLICT (folder_id, uid_validity, uid) DO NOTHING`
  )
  const addSender = db.prepare(`INSERT OR IGNORE INTO senders (sender_key, organisation) VALUES (?, ?)`)
  const finish = db.prepare(
    `UPDATE folders SET last_synced_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
       unread_count = (SELECT COUNT(*) FROM messages WHERE folder_id = @id AND is_read = 0) WHERE id = @id`
  )

  const beginTx = db.transaction((target: SyncTarget, messageCount: number): number => {
    clearSeen.run()
    const removed = deleteStale.run(target.folderId, target.uidValidity).changes
    setOpened.run(target.uidValidity, messageCount, target.folderId)
    return removed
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
      if (f.emailId && !row.email_id) setEmailId.run({ id: row.id, accountId: target.accountId, emailId: f.emailId })
      if (row.is_read !== isRead || row.is_flagged !== isFlagged) {
        setFlags.run(isRead, isFlagged, row.id)
        updated++
      }
    }
    return { missing, updated }
  })

  const insertBatchTx = db.transaction((target: SyncTarget, batch: RemoteMessage[]): number => {
    let added = 0
    for (const m of batch) {
      const senderKey = normaliseAddress(m.senderAddress)
      addSender.run(senderKey, organisationOf(senderKey))
      added += insert.run({
        ...m,
        ...target,
        senderKey,
        recipients: JSON.stringify(m.recipients),
        isRead: m.isRead ? 1 : 0,
        isFlagged: m.isFlagged ? 1 : 0
      }).changes
    }
    return added
  })

  return {
    /** Returns how many local messages were dropped because the server renumbered the folder (new UIDVALIDITY). */
    begin: (target: SyncTarget, messageCount: number): number => beginTx(target, messageCount),
    applyFlags: (target: SyncTarget, batch: RemoteFlags[]) => applyFlagsTx(target, batch),
    /** Only call once every UID on the server has been through applyFlags. */
    removeUnseen: (folderId: number): number => deleteUnseen.run(folderId).changes,
    insertBatch: (target: SyncTarget, batch: RemoteMessage[]): number => insertBatchTx(target, batch),
    finish: (folderId: number): void => void finish.run({ id: folderId })
  }
}
export type SyncRepository = ReturnType<typeof createSyncRepository>
