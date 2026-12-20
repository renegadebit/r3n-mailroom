<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CleanupPart, CleanupPlan, CleanupRun } from '@shared/domain'
import { call } from '../api'
import { useCleanupStore } from '../stores/cleanup'
import { useNotifications } from '../stores/notifications'
import { useSyncStore } from '../stores/sync'
import { formatCount, formatDate, formatDateTime, formatSize } from '../utils/format'
import { describeRule } from '../utils/rules'
import Monogram from './Monogram.vue'

/** Previews what the decisions would move on the mail server, then moves it. */
const cleanup = useCleanupStore()
const sync = useSyncStore()
const notify = useNotifications()

const LABELS: Record<CleanupPart, { title: string; detail: string }> = {
  trash: { title: 'Bin', detail: 'Everything from senders marked Bin' },
  expire: { title: 'Past their time', detail: 'Older than the days you chose for the sender' },
  archive: { title: 'Archive', detail: 'Out of the inbox, but kept' },
  rule: { title: 'Rules for any sender', detail: 'Except senders you have decided on' }
}
const plural = (n: number, word: string) => `${formatCount(n)} ${word}${n === 1 ? '' : 's'}`

const chosen = ref<CleanupPart[]>(['trash', 'expire', 'archive', 'rule'])
const plan = ref<CleanupPlan | null>(null)
const runs = ref<CleanupRun[]>([])
const confirmDialog = ref<HTMLDialogElement>()
let latest = 0

async function load() {
  const request = ++latest
  try {
    const [p, r] = await Promise.all([call('cleanup:plan', { actions: [...chosen.value] }), call('cleanup:runs')])
    if (request !== latest) return
    plan.value = p
    runs.value = r
  } catch (err) {
    if (request === latest) notify.error(err)
  }
}
watch([chosen, () => sync.revision], load, { immediate: true, deep: true })

const syncing = computed(() => sync.active.length > 0)
const blocked = computed(() => syncing.value || cleanup.running !== null)
const selected = computed(() => plan.value?.actions.filter((a) => chosen.value.includes(a.action) && a.messageCount) ?? [])
const flagged = computed(() => plan.value?.actions.reduce((n, a) => n + a.flaggedCount, 0) ?? 0)
const withoutFolder = computed(() => plan.value?.actions.filter((a) => a.blockedCount) ?? [])

function reason(s: CleanupPlan['senders'][number]): string {
  const rule = plan.value?.rules.find((r) => r.id === s.ruleId)
  return rule ? describeRule(rule) : s.action === 'expire' ? `Older than ${s.keepDays} days` : LABELS[s.action].title
}

async function start(limit: number | null) {
  confirmDialog.value?.close()
  if (!plan.value) return
  const { asOf, token } = plan.value
  if (!(await cleanup.start({ actions: [...chosen.value], asOf, token, limit }))) await load()
}
</script>

<template>
  <div class="flex min-h-0 flex-1 gap-1.5">
    <section class="panel w-80 shrink-0 text-sm xl:w-96" aria-label="What to carry out">
      <div v-if="plan" class="min-h-0 flex-1 overflow-y-auto p-4">
        <h2 class="font-semibold">Move email on your mail server</h2>
        <ul class="mt-2 space-y-1">
          <li v-for="a in plan.actions" :key="a.action">
            <label class="flex items-start gap-2.5 rounded-field p-1.5" :class="a.messageCount ? 'cursor-pointer hover:bg-base-200' : 'opacity-50'">
              <input v-model="chosen" type="checkbox" class="checkbox checkbox-sm checkbox-primary mt-0.5" :value="a.action" :disabled="!a.messageCount || cleanup.running !== null" />
              <span class="flex-1">
                <span class="flex justify-between gap-2 font-medium"><span>{{ LABELS[a.action].title }}</span><span class="tabular-nums">{{ formatCount(a.messageCount) }}</span></span>
                <span class="flex justify-between gap-2 text-xs text-base-content/60"><span>{{ LABELS[a.action].detail }}</span><span class="whitespace-nowrap tabular-nums">{{ formatSize(a.totalSize) }}</span></span>
              </span>
            </label>
          </li>
        </ul>
        <p v-if="flagged" class="mt-2 text-xs text-base-content/70">{{ plural(flagged, 'flagged message') }} will stay where {{ flagged === 1 ? 'it is' : 'they are' }}.</p>
        <p v-for="a in withoutFolder" :key="a.action" class="mt-2 text-xs text-warning">
          {{ plural(a.blockedCount, 'message') }} cannot be moved: the account has no {{ a.action === 'rule' ? 'bin or archive' : a.action === 'archive' ? 'archive' : 'bin' }} folder that Mailroom recognises. Try Refresh folders in Accounts.
        </p>

        <div v-if="cleanup.running" class="mt-4" role="status">
          <p class="tabular-nums">{{ cleanup.running.kind === 'apply' ? 'Moving' : 'Putting back' }} {{ formatCount(cleanup.running.processed) }} of {{ formatCount(cleanup.running.total) }}</p>
          <progress class="progress progress-primary mt-1 w-full" :value="cleanup.running.processed" :max="cleanup.running.total" aria-label="Progress" />
          <button class="btn btn-sm mt-1" @click="cleanup.stop()">Stop</button>
        </div>
        <div v-else class="mt-4 flex flex-col gap-1.5">
          <button v-if="plan.messageCount > plan.sample.length" class="btn btn-sm" :class="{ 'btn-primary': !runs.length }" :disabled="blocked" data-testid="test-batch" @click="start(plan.sample.length)">
            Move {{ plan.sample.length }} as a test
          </button>
          <button class="btn btn-sm" :class="{ 'btn-primary': runs.length || plan.messageCount <= plan.sample.length }" :disabled="blocked || !plan.messageCount" data-testid="move-all" @click="confirmDialog?.showModal()">
            {{ plan.messageCount ? `Move ${plural(plan.messageCount, 'message')}…` : 'Nothing to move' }}
          </button>
          <p v-if="syncing" class="text-xs text-base-content/70">Wait for synchronisation to finish first.</p>
        </div>

        <template v-if="runs.length">
          <h2 class="mt-6 font-semibold">Moved earlier</h2>
          <ul class="mt-1 space-y-1">
            <li v-for="r in runs" :key="r.id" class="flex items-center gap-2 text-[13px]">
              <span class="min-w-0 flex-1">
                <span class="block tabular-nums">{{ plural(r.messageCount, 'message') }}, {{ formatSize(r.totalSize) }}</span>
                <span class="block text-xs text-base-content/60 tabular-nums">{{ formatDateTime(r.startedAt) }}<template v-if="r.automatic"> · automatic</template><template v-if="r.restoredCount"> · {{ formatCount(r.restoredCount) }} put back</template></span>
              </span>
              <button v-if="r.restorableCount" class="btn btn-xs" :disabled="blocked" title="Move these messages back to the folders they came from. The rules that moved them stop being automatic." @click="cleanup.putBack(r.id)">Put back</button>
            </li>
          </ul>
        </template>
      </div>
    </section>

    <section class="panel flex-1" aria-label="Preview">
      <div v-if="plan?.messageCount" class="page-body pb-3">
        <h2 class="panel-title px-2.5">{{ plan.messageCount > plan.sample.length ? `The ${plan.sample.length} a test would move` : 'What would move' }}</h2>
        <table class="data-table table table-sm table-fixed">
          <thead><tr><th class="w-52">Sender</th><th>Subject</th><th class="w-28">Received</th><th class="w-36">Goes to</th></tr></thead>
          <tbody>
            <tr v-for="m in plan.sample" :key="m.id" class="hoverable" data-sample>
              <td :title="m.senderKey"><div class="flex items-center gap-2"><Monogram :name="m.senderName || m.senderKey" /><span class="truncate">{{ m.senderName || m.senderKey || '(no sender)' }}</span></div></td>
              <td class="truncate" :title="m.subject">{{ m.subject || '(no subject)' }}</td>
              <td class="tabular-nums">{{ formatDate(m.receivedAt) }}</td>
              <td class="truncate" :title="m.toPath">{{ m.toPath }}</td>
            </tr>
          </tbody>
        </table>
        <h2 class="panel-title px-2.5 pt-5">By sender</h2>
        <table class="data-table table table-sm table-fixed">
          <thead><tr><th>Sender</th><th class="w-72">Decision or rule</th><th class="w-24 text-right">Messages</th><th class="w-24 text-right">Size</th></tr></thead>
          <tbody>
            <tr v-for="s in plan.senders" :key="`${s.senderKey} ${s.ruleId}`" class="hoverable">
              <td :title="s.senderKey">
                <div class="flex items-center gap-2">
                  <Monogram :name="s.name || s.senderKey" />
                  <span class="truncate">{{ s.name || s.senderKey || '(no sender)' }} <span v-if="s.name" class="ml-1 text-xs text-base-content/60">{{ s.senderKey }}</span></span>
                </div>
              </td>
              <td class="truncate" :title="reason(s)">{{ reason(s) }}</td>
              <td class="num">{{ formatCount(s.messageCount) }}</td>
              <td class="num">{{ formatSize(s.totalSize) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="selected.reduce((n, a) => n + a.senderCount, 0) > plan.senders.length" class="px-2.5 pt-2 text-xs text-base-content/60">Only the {{ formatCount(plan.senders.length) }} largest senders are listed. The totals include all of them.</p>
      </div>
      <p v-else-if="plan" class="p-8 text-center text-sm text-base-content/70">Nothing to move. Mark senders as Bin, Archive or Keep for a time first, or add a rule for any sender under Rules.</p>
    </section>

    <dialog ref="confirmDialog" class="modal">
      <div v-if="plan" class="modal-box max-w-lg text-sm">
        <h3 class="text-base font-semibold">Move {{ plural(plan.messageCount, 'message') }} on your mail server?</h3>
        <ul class="mt-2 space-y-0.5">
          <li v-for="a in selected" :key="a.action">{{ LABELS[a.action].title }}: {{ plural(a.messageCount, 'message') }} from {{ plural(a.senderCount, 'sender') }}, {{ formatSize(a.totalSize) }}</li>
        </ul>
        <p class="mt-3 text-base-content/70">You can stop part-way, and put them back afterwards. Mail providers empty their bin on their own, often after 30 days. After that, binned email cannot be recovered.</p>
        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="confirmDialog?.close()">Cancel</button>
          <button class="btn btn-primary btn-sm" data-testid="confirm-move" @click="start(null)">Move {{ plural(plan.messageCount, 'message') }}</button>
        </div>
      </div>
    </dialog>
  </div>
</template>
