import type { AlertSound, WideRuleFields } from '@shared/domain'

export const SOUND_LABELS: Record<AlertSound, string> = { mail: 'New mail', message: 'Message', reminder: 'Reminder', text: 'Text message', alarm: 'Alarm (keeps ringing)' }

/** For example "Bin read mailing list email older than 90 days". */
export function describeRule(r: WideRuleFields): string {
  const limits = [r.olderThanDays && `older than ${r.olderThanDays} day${r.olderThanDays === 1 ? '' : 's'}`, r.largerThanMb && `larger than ${r.largerThanMb} MB`].filter(Boolean)
  return [r.action === 'trash' ? 'Bin' : 'Archive', r.readOnly && 'read', r.listsOnly && 'mailing list', 'email', limits.join(' and ')].filter(Boolean).join(' ')
}
