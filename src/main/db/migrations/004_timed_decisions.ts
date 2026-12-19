import type { Migration } from '../migrate'

/**
 * Adds the `expire` decision: keep a sender's email for `keep_days`, then bin it. The table is
 * rebuilt because SQLite cannot alter a CHECK constraint.
 */
export const migration004: Migration = {
  version: 4,
  name: 'timed_decisions',
  up: (db) => {
    db.exec(`
CREATE TABLE senders_new (
  sender_key   TEXT PRIMARY KEY,
  organisation TEXT NOT NULL,                  -- registered domain, or the address at public providers
  decision     TEXT CHECK (decision IN ('keep','expire','protect','archive','trash')),
  keep_days    INTEGER CHECK (keep_days > 0),
  decided_at   TEXT,
  CHECK ((decision IS 'expire') = (keep_days IS NOT NULL))
) WITHOUT ROWID;
INSERT INTO senders_new (sender_key, organisation, decision, decided_at)
  SELECT sender_key, organisation, decision, decided_at FROM senders;
DROP TABLE senders;
ALTER TABLE senders_new RENAME TO senders;
CREATE INDEX idx_senders_organisation ON senders (organisation);
`)
  }
}
