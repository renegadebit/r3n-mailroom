import type { AlertSound } from '@shared/domain'

/** Names of sounds that come with Windows. */
const AUDIO: Record<AlertSound, string> = {
  mail: 'Notification.Mail',
  message: 'Notification.IM',
  reminder: 'Notification.Reminder',
  text: 'Notification.SMS',
  alarm: 'Notification.Looping.Alarm'
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

/** Subjects and names come from strangers, so nothing in them may act as markup or break the document. */
const escape = (text: string) =>
  text
    .toWellFormed()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\ufffe\uffff]/g, ' ')
    .replace(/[&<>"']/g, (c) => ENTITIES[c]!)

/** A Windows notification with a chosen sound, which Electron's own options do not offer. */
export function toastXml(title: string, lines: string[], sound: AlertSound): string {
  const long = sound === 'alarm'
  const texts = [title, ...lines].map((t) => `<text>${escape(t.slice(0, 200))}</text>`).join('')
  return (
    `<toast${long ? ' duration="long"' : ''}><visual><binding template="ToastGeneric">${texts}</binding></visual>` +
    `<audio src="ms-winsoundevent:${AUDIO[sound]}" loop="${long}"/></toast>`
  )
}
