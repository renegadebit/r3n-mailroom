import type { Migration } from '../migrate'

/**
 * A decision that moves email can be made automatic: it is then carried out after each
 * synchronisation. Moves remember their sender, so putting email back can turn that off.
 */
export const migration006: Migration = {
  version: 6,
  name: 'automatic_rules',
  up: `
ALTER TABLE senders ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0,1));
ALTER TABLE cleanup_runs ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0,1));
ALTER TABLE cleanup_moves ADD COLUMN sender_key TEXT;   -- NULL for moves made before this version
`
}
