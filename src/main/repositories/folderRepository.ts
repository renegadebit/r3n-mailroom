import type { Folder } from '@shared/domain'
import type { Db } from '../db/connection'
import type { RemoteFolder } from '../engine/types'

interface FolderRow {
  id: number
  account_id: number
  path: string
  name: string
  depth: number
  special_use: string | null
  is_selectable: number
  on_server: number
  message_count: number | null
  unread_count: number | null
  local_count: number
  last_synced_at: string | null
}

const toFolder = (r: FolderRow): Folder => ({
  id: r.id,
  accountId: r.account_id,
  path: r.path,
  name: r.name,
  depth: r.depth,
  specialUse: r.special_use,
  selectable: r.is_selectable === 1,
  onServer: r.on_server === 1,
  messageCount: r.message_count,
  unreadCount: r.unread_count,
  localCount: r.local_count,
  lastSyncedAt: r.last_synced_at
})

export function createFolderRepository(db: Db) {
  const select = `SELECT f.*, (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id) AS local_count FROM folders f`
  const listStmt = db.prepare<[number], FolderRow>(`${select} WHERE f.account_id = ? ORDER BY f.on_server DESC, f.sort_order, f.path`)
  const getStmt = db.prepare<[number], FolderRow>(`${select} WHERE f.id = ?`)
  const markAllMissing = db.prepare<[number]>(`UPDATE folders SET on_server = 0 WHERE account_id = ?`)
  const upsert = db.prepare(
    `INSERT INTO folders (account_id, path, name, depth, special_use, is_selectable, on_server, sort_order, message_count, unread_count)
     VALUES (@accountId, @path, @name, @depth, @specialUse, @selectable, 1, @sortOrder, @messageCount, @unreadCount)
     ON CONFLICT (account_id, path) DO UPDATE SET name = excluded.name, depth = excluded.depth, special_use = excluded.special_use,
       is_selectable = excluded.is_selectable, on_server = 1, sort_order = excluded.sort_order,
       message_count = excluded.message_count, unread_count = excluded.unread_count`
  )
  const deleteMissingEmpty = db.prepare<[number]>(
    `DELETE FROM folders WHERE account_id = ? AND on_server = 0 AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.folder_id = folders.id)`
  )

  const replaceAllTx = db.transaction((accountId: number, folders: RemoteFolder[]) => {
    markAllMissing.run(accountId)
    folders.forEach((f, sortOrder) => upsert.run({ ...f, accountId, sortOrder, selectable: f.selectable ? 1 : 0 }))
    deleteMissingEmpty.run(accountId)
  })

  return {
    list: (accountId: number): Folder[] => listStmt.all(accountId).map(toFolder),
    get: (id: number): Folder | undefined => {
      const row = getStmt.get(id)
      return row && toFolder(row)
    },
    /** Record the server's folder list. Folders it no longer lists are kept while they hold local messages. */
    replaceAll: (accountId: number, folders: RemoteFolder[]): void => void replaceAllTx(accountId, folders)
  }
}
export type FolderRepository = ReturnType<typeof createFolderRepository>
