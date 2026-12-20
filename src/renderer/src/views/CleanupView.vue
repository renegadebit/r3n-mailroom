<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { CleanupAge, CleanupDecision, CleanupGroup, CleanupPage, CleanupTotal, DecisionRecord } from '@shared/domain'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import CleanupRunPanel from '../components/CleanupRunPanel.vue'
import MessageTable from '../components/MessageTable.vue'
import Monogram from '../components/Monogram.vue'
import { useDebounced } from '../composables/useDebounced'
import { useAccountsStore } from '../stores/accounts'
import { useNotifications } from '../stores/notifications'
import { useSyncStore } from '../stores/sync'
import { formatCount, formatDate, formatSize } from '../utils/format'
import { isTypingTarget, modalOpen } from '../utils/keys'

type Show = 'undecided' | CleanupDecision

const DECISIONS: { value: CleanupDecision; label: string; key: string; hint: string }[] = [
  { value: 'keep', label: 'Keep', key: 'K', hint: 'Leave their email alone' },
  { value: 'expire', label: 'Keep for a time', key: 'D', hint: 'Keep new email for the chosen number of days, then bin it' },
  { value: 'protect', label: 'Protect', key: 'P', hint: 'Keep, and never include this sender in a cleanup' },
  { value: 'archive', label: 'Archive', key: 'A', hint: 'Take their email out of the inbox but keep it, including later email, each time you carry out' },
  { value: 'trash', label: 'Bin', key: 'B', hint: 'Bin everything from them, including later email, each time you carry out. Rules can make this automatic.' }
]
const TABS: { value: Show; label: string }[] = [{ value: 'undecided', label: 'To review' }, ...DECISIONS]
const DAY_CHOICES = [3, 7, 14, 30, 60, 90, 180, 365]
/** How long "Keep for a time" keeps email. Stays as chosen while working through the list. */
const days = ref(30)
const labelOf = (d: CleanupDecision) => (d === 'expire' ? `Keep ${days.value} days` : DECISIONS.find((x) => x.value === d)!.label)
const plural = (n: number, word: string) => `${formatCount(n)} ${word}${n === 1 ? '' : 's'}`

const accounts = useAccountsStore()
const sync = useSyncStore()
const notify = useNotifications()

const options = reactive({ show: 'undecided' as Show, groupBy: 'sender' as 'sender' | 'domain', preset: 'all' as 'all' | 'few' | 'unread' | 'lists', sort: 'count' as 'count' | 'size' | 'recent' })
const search = ref('')
const appliedSearch = useDebounced(search)
const filter = computed(() => ({ show: options.show, groupBy: options.groupBy, preset: options.preset, search: appliedSearch.value }))
const narrowed = computed(() => options.preset !== 'all' || appliedSearch.value !== '')

/** Showing the preview of what the decisions would move, instead of the queue. */
const carryingOut = ref(false)
const page = ref<CleanupPage | null>(null)
const totals = ref<CleanupTotal[]>([])
const index = ref(0)
const current = computed<CleanupGroup | null>(() => page.value?.rows[index.value] ?? null)
const messageFilters = computed(() => ({ accountId: null, folderId: null, cleanup: { show: options.show, groupBy: options.groupBy, key: current.value?.key ?? '' } }))
const isCurrent = (d: CleanupDecision) => d === options.show && (d !== 'expire' || current.value?.keepDays === days.value)

/** How much of the current sender's email is already past the chosen number of days. */
const age = ref<CleanupAge | null>(null)
watch([() => current.value?.key, () => current.value?.messageCount, days], async () => {
  age.value = null
  const key = current.value?.key
  if (key === undefined) return
  const asked = days.value
  try {
    const found = await call('cleanup:age', { show: options.show, groupBy: options.groupBy, key, days: asked })
    if (current.value?.key === key && days.value === asked) age.value = found
  } catch (err) {
    notify.error(err)
  }
})
// Among timed senders, start from what was chosen for each.
watch(() => (options.show === 'expire' ? current.value?.keepDays : null), (chosen) => {
  if (chosen) days.value = chosen
})

const totalFor = (show: Show) => totals.value.find((t) => t.decision === (show === 'undecided' ? null : show))

const searchBox = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()
const bulkDialog = ref<HTMLDialogElement>()
/** Earlier decisions, newest last. Kept for as long as this screen is open. */
const undoStack = ref<{ label: string; previous: DecisionRecord[] }[]>([])
let latest = 0
let reloadTimer: ReturnType<typeof setTimeout> | undefined
/** Settles once every decision made so far is stored, so undo always takes back the last one. */
let stored: Promise<void> = Promise.resolve()

async function load(keepPlace = true) {
  clearTimeout(reloadTimer)
  const request = ++latest
  try {
    const [p, t] = await Promise.all([call('cleanup:list', { ...filter.value, sort: options.sort }), call('cleanup:totals')])
    if (request !== latest) return // something newer, or a decision, has overtaken this
    // Stay on the same sender when the order changes, for example during a synchronisation:
    // the next key press must not land on somebody else.
    const key = keepPlace ? current.value?.key : undefined
    const same = p.rows.findIndex((g) => g.key === key)
    page.value = p
    totals.value = t
    index.value = same >= 0 ? same : Math.max(0, Math.min(index.value, p.rows.length - 1))
  } catch (err) {
    if (request === latest) notify.error(err)
  }
}

// A group's key means something else in another list, so never leave the old one to be acted on.
watch([() => options.show, () => options.groupBy], () => (page.value = null), { flush: 'sync' })
watch([filter, () => options.sort], () => {
  index.value = 0
  listEl.value?.scrollTo({ top: 0 })
  void load(false)
}, { immediate: true })
watch(() => sync.revision, () => void load())

function move(step: number) {
  const last = (page.value?.rows.length ?? 0) - 1
  index.value = Math.max(0, Math.min(last, index.value + step))
  void nextTick(() => listEl.value?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest' }))
}

function record(label: string, request: Promise<DecisionRecord[]>) {
  stored = Promise.all([stored, request]).then(([, previous]) => {
    if (previous.length) undoStack.value.push({ label, previous })
  }).catch(notify.error)
  // Working quickly through the list should not queue up a reload per key press.
  void stored.then(() => {
    clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => void load(), 250)
  })
}

/** Decide for the current group. It leaves the list at once, so the next is ready for the next key. */
function decide(decision: CleanupDecision | null) {
  const group = current.value
  if (!group || !page.value || (decision && isCurrent(decision))) return
  if (decision === null && options.show === 'undecided') return
  latest++ // a list requested before this decision would bring the group back
  const keepDays = decision === 'expire' ? days.value : null
  if (decision === options.show) {
    // Only the number of days changes, so the group stays where it is.
    page.value = { ...page.value, rows: page.value.rows.map((g) => (g.key === group.key ? { ...g, keepDays } : g)) }
  } else page.value = { ...page.value, total: page.value.total - 1, rows: page.value.rows.filter((g) => g.key !== group.key) }
  index.value = Math.max(0, Math.min(index.value, page.value.rows.length - 1))
  const label = `${decision ? labelOf(decision) : 'Return to review'}: ${group.name || group.key || '(no sender)'}`
  record(label, call('cleanup:decide', { filter: { ...filter.value }, key: group.key, decision, keepDays }))
}

function decideAll(decision: CleanupDecision) {
  const count = page.value?.matching.senderCount ?? 0
  bulkDialog.value?.close()
  record(`${labelOf(decision)}: ${plural(count, 'sender')}`, call('cleanup:decide', { filter: { ...filter.value }, key: null, decision, keepDays: decision === 'expire' ? days.value : null }))
}

async function undo() {
  await stored
  const last = undoStack.value.pop()
  if (!last) return
  latest++
  try {
    await call('cleanup:restore', last.previous.map((p) => ({ ...p })))
    notify.info(`Undone. ${last.label}`)
  } catch (err) {
    undoStack.value.push(last)
    notify.error(err)
  }
  await load()
}

/** Give the keyboard back to the shortcuts once something has been picked from a dropdown. */
function releaseSelect(e: Event) {
  if (e.target instanceof HTMLSelectElement) e.target.blur()
}

function onKeydown(e: KeyboardEvent) {
  if (carryingOut.value || modalOpen() || isTypingTarget(e.target) || e.altKey) return
  const key = e.key.toLowerCase()
  if (e.ctrlKey) {
    if (key !== 'z' || e.shiftKey) return
    e.preventDefault()
    void undo()
    return
  }
  const decision = DECISIONS.find((d) => d.key.toLowerCase() === key)
  if (decision) {
    // Holding a key down must not decide for a run of senders.
    if (!e.repeat) decide(decision.value)
  } else if (key === 'r' && !e.repeat) decide(null)
  else if (key === 'arrowdown') move(1)
  else if (key === 'arrowup') move(-1)
  else if (key === '/') searchBox.value?.focus()
  else return
  e.preventDefault()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  clearTimeout(reloadTimer)
})
</script>

<template>
  <div class="page" @change="releaseSelect">
    <div class="panel page-toolbar flex-row flex-wrap py-2">
      <div class="segmented" role="group" aria-label="Which senders to show">
        <button
          v-for="t in TABS"
          :key="t.value"
          :aria-pressed="!carryingOut && options.show === t.value"
          :title="`${plural(totalFor(t.value)?.messageCount ?? 0, 'message')}, ${formatSize(totalFor(t.value)?.totalSize ?? 0)}`"
          @click="options.show = t.value; carryingOut = false"
        >
          {{ t.label }} <span class="ml-0.5 font-normal tabular-nums opacity-75">{{ formatCount(totalFor(t.value)?.senderCount ?? 0) }}</span>
        </button>
      </div>
      <button class="btn btn-ghost btn-sm" :disabled="!undoStack.length" :title="undoStack.at(-1)?.label" @click="undo">Undo <kbd class="kbd kbd-xs">Ctrl Z</kbd></button>
      <div class="flex-1" />
      <span class="text-xs text-base-content/60">Nothing moves until you carry it out, or make the rule automatic.</span>
      <button class="btn btn-sm" :class="{ 'btn-primary': carryingOut }" :aria-pressed="carryingOut" data-testid="carry-out" @click="carryingOut = !carryingOut">Carry out…</button>
    </div>

    <CleanupRunPanel v-if="carryingOut" />
    <div v-else class="flex min-h-0 flex-1 gap-1.5">
      <section class="panel w-80 shrink-0 xl:w-96" aria-label="Senders">
        <div class="grid grid-cols-2 gap-1.5 p-2">
          <input ref="searchBox" v-model="search" type="search" class="input input-sm col-span-2 w-full" maxlength="200" placeholder="Search senders (/)" aria-label="Search senders" @keydown.esc="searchBox?.blur()" />
          <select v-model="options.preset" class="select select-sm w-full" aria-label="Filter">
            <option value="all">All senders</option>
            <option value="few">Fewer than 5 messages</option>
            <option value="unread">Nothing ever read</option>
            <option value="lists">Mailing lists</option>
          </select>
          <select v-model="options.groupBy" class="select select-sm w-full" aria-label="Group by" title="Senders at providers such as Gmail are always kept separate">
            <option value="sender">By address</option>
            <option value="domain">By company domain</option>
          </select>
          <select v-model="options.sort" class="select select-sm w-full" aria-label="Order">
            <option value="count">Most messages first</option>
            <option value="size">Largest first</option>
            <option value="recent">Most recent first</option>
          </select>
          <button v-if="narrowed && options.show === 'undecided' && page?.matching.senderCount" class="btn btn-sm" @click="bulkDialog?.showModal()">Decide for all {{ formatCount(page.matching.senderCount) }}…</button>
          <span v-else-if="page" class="self-center pr-1 text-right text-xs text-base-content/60 tabular-nums">{{ plural(page.matching.messageCount, 'message') }}, {{ formatSize(page.matching.totalSize) }}</span>
        </div>

        <p v-if="page?.unlabelledCount && options.preset === 'lists'" class="px-4 pb-2 text-xs text-base-content/70">{{ plural(page.unlabelledCount, 'message') }} not checked for mailing lists yet. <RouterLink to="/accounts" class="link">Synchronise the folder</RouterLink> to check them.</p>
        <p v-if="page && !page.rows.length" class="p-6 text-center text-sm text-base-content/70">
          <template v-if="!accounts.synced.length">Senders to review appear here once a folder has been synchronised. <RouterLink to="/accounts" class="link">Go to Accounts</RouterLink></template>
          <template v-else-if="narrowed">No senders match.</template>
          <template v-else-if="options.show === 'undecided'">Every sender has been reviewed.</template>
          <template v-else>No senders here yet.</template>
        </p>
        <ul v-else-if="page" ref="listEl" class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          <li v-for="(g, i) in page.rows" :key="g.key" :data-active="i === index">
            <button tabindex="-1" class="list-item" :aria-current="i === index" @click="index = i">
              <span class="flex items-center gap-2.5">
                <Monogram :name="g.name || g.key" />
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2">
                    <span class="flex-1 truncate font-medium">{{ options.groupBy === 'domain' && g.senderCount > 1 ? g.key : g.name || g.key || '(no sender)' }}</span>
                    <span v-if="g.isList" class="badge badge-ghost badge-xs" title="Mostly mailing list email: it has an unsubscribe option">List</span>
                    <span v-if="g.flaggedCount" class="text-brand flex items-center gap-0.5 text-xs" :title="`${plural(g.flaggedCount, 'flagged message')}`"><AppIcon name="flag" :size="12" />{{ formatCount(g.flaggedCount) }}</span>
                    <span class="tabular-nums">{{ formatCount(g.messageCount) }}</span>
                  </span>
                  <span class="flex gap-3 text-xs text-base-content/60">
                    <span class="flex-1 truncate">{{ g.senderCount > 1 ? `${formatCount(g.senderCount)} addresses` : g.key }}</span>
                    <span v-if="options.show === 'expire'" class="whitespace-nowrap">{{ g.keepDays ? `${g.keepDays} days` : 'mixed' }}</span>
                    <span class="whitespace-nowrap tabular-nums">{{ formatSize(g.totalSize) }}</span>
                  </span>
                </span>
              </span>
            </button>
          </li>
          <li v-if="page.total > page.rows.length" class="px-3 py-2 text-xs text-base-content/60">{{ formatCount(page.total - page.rows.length) }} more appear as you work through these.</li>
        </ul>
      </section>

      <section class="panel flex-1" aria-label="Current sender">
        <template v-if="page && current">
          <div class="px-4 pt-3 pb-2">
            <div class="flex items-center gap-3">
              <Monogram :name="current.name || current.key" large />
              <div class="min-w-0">
                <h2 class="truncate text-base font-semibold">{{ current.name || current.key || '(no sender)' }} <span v-if="current.name" class="ml-1 text-sm font-normal text-base-content/60">{{ current.key }}</span></h2>
                <p class="text-[13px] text-base-content/70 tabular-nums">
                  {{ plural(current.messageCount, 'message') }} · {{ formatSize(current.totalSize) }} ·
                  {{ current.unreadCount === current.messageCount ? 'none read' : `${formatCount(current.messageCount - current.unreadCount)} read` }}
                  <template v-if="current.isList"> · mailing list</template>
                  <template v-if="current.flaggedCount"> · <span class="text-brand">{{ formatCount(current.flaggedCount) }} flagged</span></template>
                  · {{ formatDate(current.firstReceivedAt) }} to {{ formatDate(current.lastReceivedAt) }}
                </p>
              </div>
            </div>
            <div class="mt-3 flex flex-wrap gap-1.5">
              <button v-for="d in DECISIONS" :key="d.value" class="btn btn-sm" :data-decision="d.value" :disabled="isCurrent(d.value)" :title="d.hint" @click="decide(d.value)">
                {{ labelOf(d.value) }} <kbd class="kbd kbd-xs">{{ d.key }}</kbd>
              </button>
              <button v-if="options.show !== 'undecided'" class="btn btn-ghost btn-sm" @click="decide(null)">Return to review <kbd class="kbd kbd-xs">R</kbd></button>
              <button v-else class="btn btn-ghost btn-sm" :disabled="index >= page.rows.length - 1" @click="move(1)">Skip <kbd class="kbd kbd-xs">↓</kbd></button>
            </div>
            <p class="mt-2 flex items-center gap-2 text-[13px] text-base-content/70">
              <label class="flex items-center gap-2">Keep for a time means
                <select v-model.number="days" class="select select-xs w-24" aria-label="Days to keep">
                  <option v-for="n in DAY_CHOICES" :key="n" :value="n">{{ n }} days</option>
                </select>
              </label>
              <span v-if="age" class="tabular-nums" data-age>{{ age.messageCount ? `${formatCount(age.messageCount)} of ${formatCount(current.messageCount)} are already older (${formatSize(age.totalSize)})` : 'None are older yet' }}</span>
            </p>
          </div>
          <MessageTable class="min-h-0 flex-1" :filters="messageFilters" :hide-sender="current.senderCount === 1" />
        </template>
      </section>
    </div>

    <dialog ref="bulkDialog" class="modal">
      <div v-if="page" class="modal-box max-w-xl text-sm">
        <h3 class="text-base font-semibold">Decide for {{ plural(page.matching.senderCount, 'sender') }}</h3>
        <p class="mt-2">This covers every sender matching the current filter: {{ plural(page.matching.messageCount, 'message') }}, {{ formatSize(page.matching.totalSize) }}.</p>
        <p v-if="page.matching.flaggedCount" class="alert alert-warning alert-soft mt-3 py-2">{{ plural(page.matching.flaggedCount, 'message') }} among them {{ page.matching.flaggedCount === 1 ? 'is' : 'are' }} flagged as important.</p>
        <p class="mt-2 text-base-content/70">Senders you have already decided on are not affected. You can undo this.</p>
        <div class="modal-action">
          <button class="btn btn-ghost btn-sm mr-auto" @click="bulkDialog?.close()">Cancel</button>
          <button v-for="d in DECISIONS" :key="d.value" class="btn btn-sm" :title="d.hint" @click="decideAll(d.value)">{{ labelOf(d.value) }}</button>
        </div>
      </div>
    </dialog>
  </div>
</template>
