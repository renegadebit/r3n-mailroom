import type { Migration } from '../migrate'

/**
 * `is_list` marks email that offers a way to unsubscribe. It is NULL for messages stored before
 * this version, until a full synchronisation asks the server about them.
 *
 * `rules` holds rules that are not about one sender. Those about a sender stay in `senders`. Ids
 * are never reused, so a recorded move always points at the rule that caused it, or at nothing.
 */
export const migration008: Migration = {
  version: 8,
  name: 'mailing_lists_and_wide_rules',
  up: `
ALTER TABLE messages ADD COLUMN is_list INTEGER CHECK (is_list IN (0,1));
CREATE INDEX idx_messages_unlabelled ON messages (folder_id) WHERE is_list IS NULL;
DROP INDEX idx_messages_sender;
CREATE INDEX idx_messages_sender ON messages (sender_key, received_at, is_read, size, account_id, folder_id, is_primary, is_flagged, is_list);

CREATE TABLE rules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action      TEXT NOT NULL CHECK (action IN ('trash','archive')),
  lists_only  INTEGER NOT NULL CHECK (lists_only IN (0,1)),
  read_only   INTEGER NOT NULL CHECK (read_only IN (0,1)),   -- only email that has been read
  older_days  INTEGER CHECK (older_days > 0),
  larger_mb   INTEGER CHECK (larger_mb > 0),
  automatic   INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0,1)),
  -- Never a rule about all email.
  CHECK (lists_only OR read_only OR older_days IS NOT NULL OR larger_mb IS NOT NULL)
);
ALTER TABLE cleanup_moves ADD COLUMN rule_id INTEGER;        -- NULL when a sender's decision moved it
`
}
