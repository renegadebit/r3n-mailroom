import type { Database } from 'better-sqlite3'
import { migration001 } from './migrations/001_initial_schema'
import { migration002 } from './migrations/002_message_copies'
import { migration003 } from './migrations/003_sender_decisions'
import { migration004 } from './migrations/004_timed_decisions'
import { migration005 } from './migrations/005_cleanup_runs'
import { migration006 } from './migrations/006_automatic_rules'
import { migration007 } from './migrations/007_quick_sync'
import { migration008 } from './migrations/008_mailing_lists_and_wide_rules'
import { migration009 } from './migrations/009_sound_alerts'

export interface Migration {
  version: number
  name: string
  /** SQL script or a function run inside the migration's transaction. */
  up: string | ((db: Database) => void)
}

/** Ordered list of all migrations. Append only: never edit a released migration. */
export const MIGRATIONS: readonly Migration[] = [migration001, migration002, migration003, migration004, migration005, migration006, migration007, migration008, migration009]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0

export class SchemaTooNewError extends Error {
  constructor(found: number) {
    super(
      `This database uses schema version ${found}, but this version of R3N Mailroom only understands up to ${LATEST_SCHEMA_VERSION}. ` +
        'Please update the application.'
    )
    this.name = 'SchemaTooNewError'
  }
}

export function getSchemaVersion(db: Database): number {
  const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'`).get()
  if (!exists) return 0
  const row = db.prepare(`SELECT MAX(version) AS v FROM schema_migrations`).get() as { v: number | null }
  return row.v ?? 0
}

/**
 * Apply pending migrations. Each migration runs in its own transaction together
 * with its schema_migrations bookkeeping row, so a failure leaves the database
 * at the previous consistent version.
 */
export function runMigrations(db: Database, migrations: readonly Migration[] = MIGRATIONS): { from: number; to: number } {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`)

  const from = getSchemaVersion(db)
  const latest = migrations[migrations.length - 1]?.version ?? 0
  if (from > latest) throw new SchemaTooNewError(from)

  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i]!.version <= migrations[i - 1]!.version) throw new Error('Migrations must be in strictly increasing order')
  }

  const record = db.prepare(`INSERT INTO schema_migrations (version, name) VALUES (?, ?)`)
  for (const m of migrations) {
    if (m.version <= from) continue
    db.transaction(() => {
      if (typeof m.up === 'string') db.exec(m.up)
      else m.up(db)
      record.run(m.version, m.name)
    })()
  }

  const fkProblems = db.pragma('foreign_key_check') as unknown[]
  if (fkProblems.length > 0) throw new Error(`Foreign key check failed after migration: ${JSON.stringify(fkProblems.slice(0, 5))}`)

  return { from, to: getSchemaVersion(db) }
}
