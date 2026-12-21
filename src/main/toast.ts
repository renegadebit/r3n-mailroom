import { Notification } from 'electron'
import type { AlertSound } from '@shared/domain'
import { AppError } from './errors'
import { toastXml } from './toastXml'

/** A collected Notification loses its click, so the latest few are kept. */
const shown: Notification[] = []

/** Show a notification that plays a sound. Rejects if Windows does not show it. */
export function showToast({ title, lines, sound, onClick }: { title: string; lines: string[]; sound: AlertSound; onClick: () => void }): Promise<void> {
  const toast = new Notification(process.platform === 'win32' ? { toastXml: toastXml(title, lines, sound) } : { title, body: lines.join('\n') })
  shown.push(toast)
  if (shown.length > 10) shown.shift()
  toast.on('click', onClick)
  return new Promise((resolve, reject) => {
    const fail = (reason: string) => reject(new AppError('CONFLICT', `Windows did not show the notification (${reason}). Check that notifications are on for R3N Mailroom in Windows settings.`))
    const timer = setTimeout(() => fail('no answer'), 5000)
    toast.once('show', () => {
      clearTimeout(timer)
      resolve()
    })
    toast.once('failed', (_event, error) => {
      clearTimeout(timer)
      fail(error)
    })
    toast.show()
  })
}
