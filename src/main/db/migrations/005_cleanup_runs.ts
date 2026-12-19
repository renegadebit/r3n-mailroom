import type { Migration } from '../migrate'

/**
 * What each cleanup moved on the server, and where to, so it can be put back. `to_uid` is
 * NULL when the server did not say, in which case only the mail provider can undo the move.
 */
export const migration005: Migration = {
  version: 5,
  name: 'cleanup_runs',
  up: `
CREATE TABLE cleanup_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE cleanup_moves (
  id              INTEGER PRIMARY KEY,
  run_id          INTEGER NOT NULL REFERENCES cleanup_runs(id) ON DELETE CASCADE,
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  from_path       TEXT NOT NULL,
  to_path         TEXT NOT NULL,
  to_uid_validity INTEGER,
  to_uid          INTEGER,
  size            INTEGER NOT NULL,
  restored_at     TEXT
);
CREATE INDEX idx_cleanup_moves_run ON cleanup_moves (run_id);
CREATE INDEX idx_cleanup_moves_account ON cleanup_moves (account_id);
`
}
