import type { Migration } from '../migrate'

/**
 * Initial schema.
 *
 * Conventions:
 * - Timestamps: TEXT ISO-8601 UTC. Booleans: INTEGER 0/1. Sizes: INTEGER bytes.
 * - `folders` and `messages` are a local copy of server data and can be rebuilt by syncing.
 */
export const migration001: Migration = {
  version: 1,
  name: 'initial_schema',
  up: `
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,              -- JSON-encoded
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE accounts (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
  email       TEXT NOT NULL,
  host        TEXT NOT NULL,
  port        INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  security    TEXT NOT NULL CHECK (security IN ('tls','starttls')),
  username    TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Apart from accounts so that ordinary queries never read it. The secret is ciphertext
-- from the operating system's credential encryption; this file alone cannot reveal it.
CREATE TABLE account_credentials (
  account_id  INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  secret      BLOB NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE folders (
  id             INTEGER PRIMARY KEY,
  account_id     INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  path           TEXT NOT NULL,
  name           TEXT NOT NULL,
  depth          INTEGER NOT NULL DEFAULT 0,
  special_use    TEXT,
  is_selectable  INTEGER NOT NULL DEFAULT 1 CHECK (is_selectable IN (0,1)),
  on_server      INTEGER NOT NULL DEFAULT 1 CHECK (on_server IN (0,1)),
  sort_order     INTEGER NOT NULL DEFAULT 0,   -- server's listing order
  message_count  INTEGER,
  unread_count   INTEGER,
  uid_validity   INTEGER,                      -- of the messages stored locally
  last_synced_at TEXT,                         -- last complete synchronisation
  UNIQUE (account_id, path)
);

CREATE TABLE messages (
  id               INTEGER PRIMARY KEY,
  account_id       INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  folder_id        INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  uid_validity     INTEGER NOT NULL,
  uid              INTEGER NOT NULL,
  message_id       TEXT,
  sender_key       TEXT NOT NULL,              -- normalised address, '' if none; groups Senders
  sender_name      TEXT NOT NULL,
  sender_address   TEXT NOT NULL,              -- as received
  recipients       TEXT NOT NULL,              -- JSON array of {kind, name, address}
  subject          TEXT NOT NULL,
  received_at      TEXT NOT NULL,
  sent_at          TEXT,
  size             INTEGER NOT NULL,
  is_read          INTEGER NOT NULL CHECK (is_read IN (0,1)),
  is_flagged       INTEGER NOT NULL CHECK (is_flagged IN (0,1)),
  attachment_count INTEGER,                    -- NULL if the server did not say
  -- What identifies a message in IMAP, so repeated syncs cannot create duplicates.
  UNIQUE (folder_id, uid_validity, uid)
);

CREATE INDEX idx_messages_received ON messages (received_at);
CREATE INDEX idx_messages_folder_received ON messages (folder_id, received_at);
CREATE INDEX idx_messages_account_received ON messages (account_id, received_at);
-- Covers the Senders totals, so grouping never reads the table itself.
CREATE INDEX idx_messages_sender ON messages (sender_key, received_at, is_read, size, account_id, folder_id);
`
}
