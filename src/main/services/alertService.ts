import type { AlertSound, Folder } from '@shared/domain'
import type { RemoteMessage } from '../engine/types'
import type { AlertRepository } from '../repositories/alertRepository'

/** New email that matched, for one notification with one sound. */
export interface Ring {
  sound: AlertSound
  /** The first that matched. */
  sender: string
  subject: string
  /** How many more matched in the same synchronisation. */
  others: number
}

/**
 * Email received before the last synchronisation is not news, even if it is new to this folder:
 * it may have been put back or moved. The margin covers long runs and clocks that differ.
 */
const MARGIN_MS = 3_600_000
const REMEMBERED = 1000

/** Compares as a person would: without regard to letter case, spacing or full-width letters. */
const plain = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

/** Plays a sound when new email has a chosen text in its subject. */
export function createAlertService({ alerts, onRing }: { alerts: Pick<AlertRepository, 'all'>; onRing: (ring: Ring) => void }) {
  /** Gmail shows one message in several folders, but it should ring once. */
  const rung = new Set<string>()

  return {
    /** Follows one synchronisation of a folder, given as it was before. */
    watch(folder: Pick<Folder, 'accountId' | 'specialUse' | 'lastSyncedAt'>, ownAddress: string) {
      const enabled = alerts.all().filter((a) => a.enabled)
      const unwanted = ['\\Sent', '\\Drafts', '\\Trash', '\\Junk'].includes(folder.specialUse ?? '')
      // The first synchronisation brings in old email only.
      const after = folder.lastSyncedAt && !unwanted && enabled.length ? Date.parse(folder.lastSyncedAt) - MARGIN_MS : Infinity
      let ring: Ring | null = null
      return {
        added(messages: RemoteMessage[]): void {
          for (const m of messages) {
            if (!(Date.parse(m.receivedAt) > after)) continue
            // Gmail's All Mail holds sent email too.
            if (folder.specialUse === '\\All' && m.senderAddress.toLowerCase() === ownAddress.toLowerCase()) continue
            const subject = plain(m.subject)
            const match = enabled.find((a) => subject.includes(plain(a.contains)))
            if (!match) continue
            if (m.emailId) {
              const key = `${folder.accountId} ${m.emailId}`
              if (rung.has(key)) continue
              rung.add(key)
              if (rung.size > REMEMBERED) rung.delete(rung.values().next().value!)
            }
            if (ring) ring.others++
            else ring = { sound: match.sound, sender: m.senderName || m.senderAddress, subject: m.subject, others: 0 }
          }
        },
        ended(): void {
          if (ring) onRing(ring)
        }
      }
    }
  }
}
export type AlertService = ReturnType<typeof createAlertService>
