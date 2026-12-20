import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { CleanupStatus } from '@shared/domain'
import type { ChannelInput } from '@shared/ipc/contract'
import { call } from '../api'
import { formatCount } from '../utils/format'
import { useAccountsStore } from './accounts'
import { useNotifications } from './notifications'
import { useSyncStore } from './sync'

/** Moving email on the server, with progress pushed from the main process. */
export const useCleanupStore = defineStore('cleanup', () => {
  const accounts = useAccountsStore()
  const notify = useNotifications()
  const sync = useSyncStore()
  const status = ref<CleanupStatus | null>(null)
  const running = computed(() => (status.value?.state === 'running' ? status.value : null))

  function receive(next: CleanupStatus) {
    status.value = next
    if (next.state === 'running') return
    sync.changed()
    void accounts.load().catch(() => {})
    const summary = describeOutcome(next)
    if (next.state === 'error') notify.error(`${summary} ${next.error}`)
    else notify.success(summary)
  }

  async function init() {
    window.r3n.on('cleanup:progress', receive)
    status.value = await call('cleanup:status')
  }

  async function attempt(request: () => Promise<CleanupStatus>): Promise<boolean> {
    try {
      const started = await request()
      // Progress events may already have overtaken this answer.
      if (status.value?.state !== 'running') status.value = started
      return true
    } catch (err) {
      notify.error(err)
      return false
    }
  }

  return {
    status,
    running,
    init,
    start: (input: ChannelInput<'cleanup:start'>) => attempt(() => call('cleanup:start', input)),
    putBack: (runId: number) => attempt(() => call('cleanup:putBack', { runId })),
    stop: () => call('cleanup:stop').catch(notify.error)
  }
})

const messages = (n: number) => `${formatCount(n)} message${n === 1 ? '' : 's'}`

export function describeOutcome(s: CleanupStatus): string {
  const parts = [s.kind === 'apply' ? `${messages(s.moved)} moved${s.automatic ? ' by your automatic rules' : ''}.` : `${messages(s.moved)} put back.`]
  if (s.state === 'stopped') parts.unshift('Stopped.')
  if (s.flagged) parts.push(`${messages(s.flagged)} left alone because they are now flagged.`)
  if (s.unread) parts.push(`${messages(s.unread)} left alone because they are unread.`)
  if (s.missing) parts.push(`${messages(s.missing)} no longer there.`)
  return parts.join(' ')
}
