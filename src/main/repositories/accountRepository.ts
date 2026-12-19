import type { Account, ConnectionSecurity } from '@shared/domain'
import type { Db } from '../db/connection'

interface AccountRow {
  id: number
  name: string
  email: string
  host: string
  port: number
  security: ConnectionSecurity
  username: string
  has_password: number
  created_at: string
  updated_at: string
}

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  email: r.email,
  host: r.host,
  port: r.port,
  security: r.security,
  username: r.username,
  hasPassword: r.has_password === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export type AccountWrite = Pick<Account, 'name' | 'email' | 'host' | 'port' | 'security' | 'username'>

export function createAccountRepository(db: Db) {
  const select = `SELECT a.*, EXISTS (SELECT 1 FROM account_credentials c WHERE c.account_id = a.id) AS has_password FROM accounts a`
  const listStmt = db.prepare<[], AccountRow>(`${select} ORDER BY a.name`)
  const getStmt = db.prepare<[number], AccountRow>(`${select} WHERE a.id = ?`)
  const insertStmt = db.prepare(
    `INSERT INTO accounts (name, email, host, port, security, username) VALUES (@name, @email, @host, @port, @security, @username)`
  )
  const updateStmt = db.prepare(
    `UPDATE accounts SET name = @name, email = @email, host = @host, port = @port, security = @security, username = @username,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = @id`
  )
  const deleteStmt = db.prepare<[number]>(`DELETE FROM accounts WHERE id = ?`)
  const deleteFoldersStmt = db.prepare<[number]>(`DELETE FROM folders WHERE account_id = ?`)
  /** Forget senders that no longer have messages, unless the user decided something about them. */
  const deleteUnusedSenders = db.prepare(
    `DELETE FROM senders WHERE decision IS NULL AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.sender_key = senders.sender_key)`
  )
  const removing = (stmt: { run(id: number): unknown }) =>
    db.transaction((id: number) => {
      stmt.run(id)
      deleteUnusedSenders.run()
    })
  const deleteTx = removing(deleteStmt)
  const deleteFoldersTx = removing(deleteFoldersStmt)
  const getSecretStmt = db.prepare<[number], { secret: Buffer }>(`SELECT secret FROM account_credentials WHERE account_id = ?`)
  const setSecretStmt = db.prepare(
    `INSERT INTO account_credentials (account_id, secret) VALUES (?, ?)
     ON CONFLICT(account_id) DO UPDATE SET secret = excluded.secret, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  )
  const fields = ({ name, email, host, port, security, username }: AccountWrite) => ({ name, email, host, port, security, username })

  return {
    list: (): Account[] => listStmt.all().map(toAccount),
    get: (id: number): Account | undefined => {
      const row = getStmt.get(id)
      return row && toAccount(row)
    },
    insert: (a: AccountWrite): number => Number(insertStmt.run(fields(a)).lastInsertRowid),
    update: (id: number, a: AccountWrite): void => void updateStmt.run({ ...fields(a), id }),
    delete: (id: number): void => deleteTx(id),
    /** Forget the local copy of the mailbox: folders and, through them, messages. */
    deleteFolders: (id: number): void => deleteFoldersTx(id),
    getSecret: (id: number): Buffer | undefined => getSecretStmt.get(id)?.secret,
    setSecret: (id: number, secret: Buffer): void => void setSecretStmt.run(id, secret)
  }
}
export type AccountRepository = ReturnType<typeof createAccountRepository>
