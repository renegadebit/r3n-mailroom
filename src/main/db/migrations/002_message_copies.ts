import type { Migration } from '../migrate'

/**
 * Gmail shows one message in several folders, because its folders are labels. `email_id` is
 * Gmail's own id for the message, and exactly one of its rows is `is_primary`. Anything that
 * spans folders counts primary rows only. Other servers hold separate copies, which each
 * take up space, so there every row is primary.
 */
export const migration002: Migration = {
  version: 2,
  name: 'message_copies',
  up: `
ALTER TABLE messages ADD COLUMN email_id TEXT;
ALTER TABLE messages ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 1 CHECK (is_primary IN (0,1));

CREATE INDEX idx_messages_email ON messages (account_id, email_id) WHERE email_id IS NOT NULL;

-- When the counted copy goes, another takes its place.
CREATE TRIGGER messages_promote_copy AFTER DELETE ON messages
WHEN OLD.is_primary = 1 AND OLD.email_id IS NOT NULL
BEGIN
  UPDATE messages SET is_primary = 1
  WHERE id = (SELECT MIN(id) FROM messages WHERE account_id = OLD.account_id AND email_id = OLD.email_id);
END;

DROP INDEX idx_messages_received;
DROP INDEX idx_messages_account_received;
DROP INDEX idx_messages_sender;
CREATE INDEX idx_messages_received ON messages (received_at, is_primary);
CREATE INDEX idx_messages_account_received ON messages (account_id, received_at, is_primary);
CREATE INDEX idx_messages_sender ON messages (sender_key, received_at, is_read, size, account_id, folder_id, is_primary, is_flagged);
`
}
