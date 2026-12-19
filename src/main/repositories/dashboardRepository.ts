import type { DashboardSummary } from '@shared/domain'
import type { Db } from '../db/connection'

export function createDashboardRepository(db: Db) {
  const senders = db.prepare<[], { n: number }>(`SELECT COUNT(DISTINCT sender_key) AS n FROM messages WHERE is_primary = 1`)
  const accounts = db.prepare<[], DashboardSummary['accounts'][number]>(
    `SELECT a.id, a.name, a.email,
            COALESCE(m.n, 0) AS messageCount, COALESCE(m.unread, 0) AS unreadCount, COALESCE(m.size, 0) AS totalSize,
            (SELECT COUNT(*) FROM folders f WHERE f.account_id = a.id
               AND (f.last_synced_at IS NOT NULL OR EXISTS (SELECT 1 FROM messages s WHERE s.folder_id = f.id))) AS syncedFolders,
            (SELECT MAX(f.last_synced_at) FROM folders f WHERE f.account_id = a.id) AS lastSyncedAt
     FROM accounts a
     LEFT JOIN (SELECT account_id, COUNT(*) AS n, SUM(is_read = 0) AS unread, SUM(size) AS size FROM messages WHERE is_primary = 1 GROUP BY account_id) m
       ON m.account_id = a.id
     ORDER BY a.name`
  )
  return {
    summary(): DashboardSummary {
      const rows = accounts.all()
      const sum = (key: 'messageCount' | 'unreadCount' | 'totalSize') => rows.reduce((n, r) => n + r[key], 0)
      return {
        messageCount: sum('messageCount'),
        unreadCount: sum('unreadCount'),
        totalSize: sum('totalSize'),
        senderCount: senders.get()!.n,
        accounts: rows
      }
    }
  }
}
