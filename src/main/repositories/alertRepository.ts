import type { SoundAlert, SoundAlertFields } from '@shared/domain'
import type { Db } from '../db/connection'

export function createAlertRepository(db: Db) {
  const all = db.prepare<[], Omit<SoundAlert, 'enabled'> & { enabled: number }>(`SELECT id, contains, sound, enabled FROM alerts ORDER BY id`)
  const insert = db.prepare(`INSERT INTO alerts (contains, sound, enabled) VALUES (@contains, @sound, @enabled)`)
  const update = db.prepare(`UPDATE alerts SET contains = @contains, sound = @sound, enabled = @enabled WHERE id = @id`)
  const remove = db.prepare(`DELETE FROM alerts WHERE id = ?`)

  return {
    all: (): SoundAlert[] => all.all().map((a) => ({ ...a, enabled: a.enabled === 1 })),
    save(id: number | null, { contains, sound, enabled }: SoundAlertFields): void {
      const fields = { contains, sound, enabled: enabled ? 1 : 0 }
      if (id === null) insert.run(fields)
      else update.run({ id, ...fields })
    },
    remove: (id: number): void => void remove.run(id)
  }
}
export type AlertRepository = ReturnType<typeof createAlertRepository>
