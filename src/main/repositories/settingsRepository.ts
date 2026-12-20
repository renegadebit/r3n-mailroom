import type { AppSettings } from '@shared/domain'
import type { SettingsUpdate } from '@shared/schemas'
import type { Db } from '../db/connection'

export const DEFAULT_SETTINGS: AppSettings = { theme: 'system', sidebarCollapsed: false, messagesPerPage: 100, autoSyncMinutes: 15, keepInTray: true, trayExplained: false }

export function createSettingsRepository(db: Db) {
  const selectAll = db.prepare<[], { key: string; value: string }>(`SELECT key, value FROM settings`)
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  )

  function getAll(): AppSettings {
    const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS }
    for (const row of selectAll.all()) {
      try {
        settings[row.key] = JSON.parse(row.value)
      } catch {
        // Ignore corrupt values; the default remains in place.
      }
    }
    return settings as unknown as AppSettings
  }

  const updateTx = db.transaction((patch: SettingsUpdate): AppSettings => {
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) upsert.run(key, JSON.stringify(value))
    }
    return getAll()
  })

  return { getAll, update: (patch: SettingsUpdate): AppSettings => updateTx(patch) }
}
