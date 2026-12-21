import type { Migration } from '../migrate'

/** Sounds to play when the subject of new email contains some text. */
export const migration009: Migration = {
  version: 9,
  name: 'sound_alerts',
  up: `
CREATE TABLE alerts (
  id        INTEGER PRIMARY KEY,
  contains  TEXT NOT NULL CHECK (contains <> ''),
  sound     TEXT NOT NULL,
  enabled   INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1))
);
`
}
