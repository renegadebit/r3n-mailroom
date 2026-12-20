import type { Migration } from '../migrate'

/**
 * Lets an automatic synchronisation fetch only new mail. Every message up to `checked_uid` has
 * been seen; changes to those are picked up by a full synchronisation, last done at `full_synced_at`.
 */
export const migration007: Migration = {
  version: 7,
  name: 'quick_sync',
  up: `
ALTER TABLE folders ADD COLUMN checked_uid INTEGER;
ALTER TABLE folders ADD COLUMN full_synced_at TEXT;
`
}
