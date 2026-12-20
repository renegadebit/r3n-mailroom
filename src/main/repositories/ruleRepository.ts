import type { Rule, RulePage } from '@shared/domain'
import type { RuleFilter } from '@shared/schemas'
import type { Db } from '../db/connection'
import { UNLABELLED } from './cleanupRepository'
import type { MoveRepository } from './moveRepository'
import type { WideRuleRepository } from './wideRuleRepository'

/**
 * Most rules are the Cleanup Queue's decisions that move email, seen as standing instructions.
 * There is no second copy of them, so the two screens cannot disagree. Listed beside them are the
 * wider rules, which are not about one sender.
 */
export function createRuleRepository(db: Db, moves: Pick<MoveRepository, 'refreshDue'>, wideRules: Pick<WideRuleRepository, 'all'>) {
  const LIMIT = 200

  function matching(f: RuleFilter) {
    const where = [f.action ? 'x.decision = ?' : `x.decision IN ('trash', 'expire', 'archive')`]
    const params: unknown[] = f.action ? [f.action] : []
    if (f.automatic !== null) {
      where.push('x.automatic = ?')
      params.push(f.automatic ? 1 : 0)
    }
    if (f.search) {
      const pattern = `%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      where.push(`(x.sender_key LIKE ? ESCAPE '\\' OR x.sender_key IN (SELECT n.sender_key FROM messages n WHERE n.sender_name LIKE ? ESCAPE '\\'))`)
      params.push(pattern, pattern)
    }
    return { where: where.join(' AND '), params }
  }

  const due = `SELECT sender_key, COUNT(*) AS n FROM cleanup_due WHERE is_flagged = 0 AND to_path IS NOT NULL AND rule_id IS NULL GROUP BY sender_key`
  const wideDue = db.prepare<[], [number, number]>(`SELECT rule_id, COUNT(*) FROM cleanup_due WHERE is_flagged = 0 AND to_path IS NOT NULL AND rule_id IS NOT NULL GROUP BY rule_id`).raw()
  const unlabelled = db.prepare<[], number>(UNLABELLED).pluck()

  return {
    list(f: RuleFilter): RulePage {
      moves.refreshDue(new Date().toISOString())
      const { where, params } = matching(f)
      const totals = db
        .prepare<unknown[], { total: number; automatic: number; due: number }>(
          `WITH due AS (${due})
           SELECT COUNT(*) AS total, COALESCE(SUM(x.automatic), 0) AS automatic, COALESCE(SUM(CASE WHEN x.automatic = 0 THEN due.n END), 0) AS due
           FROM senders x LEFT JOIN due ON due.sender_key = x.sender_key WHERE ${where}`
        )
        .get(...params)!
      const rows = db
        .prepare<unknown[], Omit<Rule, 'automatic'> & { automatic: number }>(
          `WITH due AS (${due})
           SELECT x.sender_key AS senderKey, x.decision AS action, x.keep_days AS keepDays, x.automatic, COALESCE(due.n, 0) AS dueCount,
             COALESCE((SELECT sender_name FROM messages n WHERE n.sender_key = x.sender_key AND n.sender_name <> '' ORDER BY n.received_at DESC LIMIT 1), '') AS name
           FROM senders x LEFT JOIN due ON due.sender_key = x.sender_key WHERE ${where}
           ORDER BY dueCount DESC, x.sender_key LIMIT ${LIMIT}`
        )
        .all(...params)
      const counts = new Map(wideDue.all())
      return {
        total: totals.total,
        automaticCount: totals.automatic,
        manualDueCount: totals.due,
        rows: rows.map((r) => ({ ...r, automatic: r.automatic === 1 })),
        wide: wideRules.all().map((r) => ({ ...r, dueCount: counts.get(r.id) ?? 0 })),
        unlabelledCount: unlabelled.get()!
      }
    },

    /** Turn one rule, or with `senderKey` null every matching rule, on or off. Returns how many changed. */
    setAutomatic(f: RuleFilter, senderKey: string | null, automatic: boolean): number {
      const { where, params } = matching(senderKey === null ? f : { action: null, automatic: null, search: '' })
      const value = automatic ? 1 : 0
      return db
        .prepare(`UPDATE senders AS x SET automatic = ? WHERE ${where} AND x.automatic <> ? ${senderKey === null ? '' : 'AND x.sender_key = ?'}`)
        .run(value, ...params, value, ...(senderKey === null ? [] : [senderKey])).changes
    }
  }
}
export type RuleRepository = ReturnType<typeof createRuleRepository>
