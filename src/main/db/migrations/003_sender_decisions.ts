import { organisationOf } from '../../organisation'
import type { Migration } from '../migrate'

/**
 * One row per sender address, holding what the user decided in the Cleanup Queue. Unlike
 * messages this cannot be rebuilt from the server, so it outlives them. Decisions are only
 * recorded: nothing acts on them yet.
 */
export const migration003: Migration = {
  version: 3,
  name: 'sender_decisions',
  up: (db) => {
    db.exec(`
CREATE TABLE senders (
  sender_key   TEXT PRIMARY KEY,
  organisation TEXT NOT NULL,                  -- registered domain, or the address at public providers
  decision     TEXT CHECK (decision IN ('keep','protect','archive','trash')),
  decided_at   TEXT
) WITHOUT ROWID;
CREATE INDEX idx_senders_organisation ON senders (organisation);
`)
    const insert = db.prepare(`INSERT INTO senders (sender_key, organisation) VALUES (?, ?)`)
    const keys = db.prepare<[], string>(`SELECT DISTINCT sender_key FROM messages`).pluck().all()
    for (const key of keys) insert.run(key, organisationOf(key))
  }
}
