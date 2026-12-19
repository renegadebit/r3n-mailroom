import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { runMigrations } from './migrate'

export type Db = Database.Database

/**
 * Open (creating if needed) the SQLite database and bring its schema up to date.
 * Pass ':memory:' for tests.
 */
export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  try {
    if (path !== ':memory:') db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    db.pragma('busy_timeout = 5000')
    db.pragma('synchronous = NORMAL')
    runMigrations(db)
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

/** Current UTC timestamp in the same format SQLite defaults produce. */
export function nowTimestamp(): string {
  return new Date().toISOString()
}
