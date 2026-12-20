import type { WideRule, WideRuleFields } from '@shared/domain'
import type { Db } from '../db/connection'

type Stored = Omit<WideRule, 'listsOnly' | 'readOnly' | 'automatic'> & { listsOnly: number; readOnly: number; automatic: number }

/** Rules about any sender: which email, and where it goes. */
export function createWideRuleRepository(db: Db) {
  // Where two rules want the same message, the first in this order gets it: the bin before the archive.
  const all = db.prepare<[], Stored>(
    `SELECT id, action, lists_only AS listsOnly, read_only AS readOnly, older_days AS olderThanDays, larger_mb AS largerThanMb, automatic
     FROM rules ORDER BY action = 'archive', id`
  )
  const insert = db.prepare(
    `INSERT INTO rules (action, lists_only, read_only, older_days, larger_mb) VALUES (@action, @listsOnly, @readOnly, @olderThanDays, @largerThanMb)`
  )
  // A changed rule has to be made automatic again, because it now moves other email.
  const update = db.prepare(
    `UPDATE rules SET action = @action, lists_only = @listsOnly, read_only = @readOnly, older_days = @olderThanDays, larger_mb = @largerThanMb, automatic = 0
     WHERE id = @id AND (action, lists_only, read_only, older_days, larger_mb) IS NOT (@action, @listsOnly, @readOnly, @olderThanDays, @largerThanMb)`
  )
  const setAutomatic = db.prepare(`UPDATE rules SET automatic = ? WHERE id = ?`)
  const remove = db.prepare(`DELETE FROM rules WHERE id = ?`)

  return {
    all: (): WideRule[] => all.all().map((r) => ({ ...r, listsOnly: r.listsOnly === 1, readOnly: r.readOnly === 1, automatic: r.automatic === 1 })),
    save(id: number | null, rule: WideRuleFields): void {
      const { action, listsOnly, readOnly, olderThanDays, largerThanMb } = rule
      const fields = { action, listsOnly: listsOnly ? 1 : 0, readOnly: readOnly ? 1 : 0, olderThanDays, largerThanMb }
      if (id === null) insert.run(fields)
      else update.run({ id, ...fields })
    },
    setAutomatic: (id: number, automatic: boolean): void => void setAutomatic.run(automatic ? 1 : 0, id),
    remove: (id: number): void => void remove.run(id)
  }
}
export type WideRuleRepository = ReturnType<typeof createWideRuleRepository>
