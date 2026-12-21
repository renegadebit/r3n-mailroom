<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { CleanupAction, DecisionRecord, Rule, RulePage, SoundAlert, SoundAlertFields, WideRule, WideRuleFields } from '@shared/domain'
import { call } from '../api'
import AlertDialog from '../components/AlertDialog.vue'
import AppIcon from '../components/AppIcon.vue'
import Monogram from '../components/Monogram.vue'
import WideRuleDialog from '../components/WideRuleDialog.vue'
import { useDebounced } from '../composables/useDebounced'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useSyncStore } from '../stores/sync'
import { formatCount } from '../utils/format'
import { describeRule, SOUND_LABELS } from '../utils/rules'

const DAY_CHOICES = [3, 7, 14, 30, 60, 90, 180, 365]
const app = useAppStore()
const notify = useNotifications()
const sync = useSyncStore()

const options = reactive({ action: null as CleanupAction | null, automatic: null as boolean | null })
const search = ref('')
const appliedSearch = useDebounced(search)
const filter = computed(() => ({ ...options, search: appliedSearch.value }))
const narrowed = computed(() => options.action !== null || options.automatic !== null || appliedSearch.value !== '')
const page = ref<RulePage | null>(null)
const alerts = ref<SoundAlert[]>([])
let latest = 0

/** What is waiting for confirmation. */
const pending = ref<{ title: string; due: number; turnOn: () => Promise<void> } | null>(null)
const confirmDialog = ref<HTMLDialogElement>()
const alertDialog = ref<InstanceType<typeof AlertDialog>>()
const wideDialog = ref<InstanceType<typeof WideRuleDialog>>()

const plural = (n: number, word: string) => `${formatCount(n)} ${word}${n === 1 ? '' : 's'}`
const nameOf = (r: Rule) => r.name || r.senderKey || '(no sender)'

async function load() {
  const request = ++latest
  try {
    const p = await call('rules:list', filter.value)
    if (request === latest) page.value = p
  } catch (err) {
    if (request === latest) notify.error(err)
  }
}
watch([filter, () => sync.revision], load, { immediate: true })

async function loadAlerts() {
  try {
    alerts.value = await call('alerts:list')
  } catch (err) {
    notify.error(err)
  }
}
void loadAlerts()

const checks = computed(() => {
  const minutes = app.settings?.autoSyncMinutes
  return minutes === 0 ? 'New email is only noticed when you synchronise' : `New email is checked every ${minutes === 60 ? 'hour' : `${minutes ?? 15} minutes`}`
})

async function saveAlert(id: number | null, { contains, sound, enabled }: SoundAlertFields) {
  try {
    await call('alerts:save', { id, alert: { contains, sound, enabled } })
  } catch (err) {
    notify.error(err)
  }
  await loadAlerts()
}

async function removeAlert(alert: SoundAlert) {
  try {
    await call('alerts:delete', { id: alert.id })
    notify.info(`Removed the sound for “${alert.contains}”.`, { action: { label: 'Undo', run: () => void saveAlert(null, alert) } })
  } catch (err) {
    notify.error(err)
  }
  await loadAlerts()
}

async function setAutomatic(rule: Rule | null, automatic: boolean) {
  confirmDialog.value?.close()
  try {
    const changed = await call('rules:setAutomatic', { filter: filter.value, senderKey: rule?.senderKey ?? null, automatic })
    if (!rule) notify.success(`${plural(changed, 'rule')} ${automatic ? 'now automatic' : 'no longer automatic'}.`)
  } catch (err) {
    notify.error(err)
  }
  await load()
}

/** Turning a rule on can move a backlog at the next synchronisation, so say how much first. */
function askToTurnOn(rule: Rule | null) {
  if (rule && !rule.dueCount) return void setAutomatic(rule, true)
  if (!page.value) return
  const { total, automaticCount, manualDueCount } = page.value
  confirm(rule ? `the rule for ${nameOf(rule)}` : plural(total - automaticCount, 'rule'), rule ? rule.dueCount : manualDueCount, () => setAutomatic(rule, true))
}

function confirm(what: string, due: number, turnOn: () => Promise<void>) {
  pending.value = { title: `Make ${what} automatic?`, due, turnOn }
  confirmDialog.value?.showModal()
}

async function setWideAutomatic(rule: WideRule, automatic: boolean) {
  confirmDialog.value?.close()
  try {
    await call('rules:setWideAutomatic', { id: rule.id, automatic })
  } catch (err) {
    notify.error(err)
  }
  await load()
}

function toggleWide(rule: RulePage['wide'][number], event: Event) {
  const box = event.target as HTMLInputElement
  const wanted = box.checked
  box.checked = rule.automatic // changes once it is stored
  if (wanted && rule.dueCount) confirm(`“${describeRule(rule)}”`, rule.dueCount, () => setWideAutomatic(rule, true))
  else void setWideAutomatic(rule, wanted)
}

async function removeWide(rule: WideRule) {
  const { action, listsOnly, readOnly, olderThanDays, largerThanMb } = rule
  const fields: WideRuleFields = { action, listsOnly, readOnly, olderThanDays, largerThanMb }
  const putBack = () => void call('rules:saveWide', { id: null, rule: fields }).then(load).catch(notify.error)
  try {
    await call('rules:deleteWide', { id: rule.id })
    notify.info(`Removed: ${describeRule(rule)}.`, { action: { label: 'Undo', run: putBack } })
  } catch (err) {
    notify.error(err)
  }
  await load()
}

function toggle(rule: Rule, event: Event) {
  const box = event.target as HTMLInputElement
  const wanted = box.checked
  box.checked = rule.automatic // changes once it is stored
  if (wanted) askToTurnOn(rule)
  else void setAutomatic(rule, false)
}

async function change(rule: Rule, decision: CleanupAction | null, keepDays: number | null, done: string) {
  try {
    const previous = await call('cleanup:decide', { filter: { show: rule.action, groupBy: 'sender' }, key: rule.senderKey, decision, keepDays })
    if (previous.length) notify.info(done, { action: { label: 'Undo', run: () => void undo(previous) } })
  } catch (err) {
    notify.error(err)
  }
  await load()
}

async function undo(previous: DecisionRecord[]) {
  try {
    await call('cleanup:restore', previous)
  } catch (err) {
    notify.error(err)
  }
  await load()
}

const setDays = (rule: Rule, event: Event) => {
  const days = Number((event.target as HTMLSelectElement).value)
  void change(rule, 'expire', days, `${nameOf(rule)}: bin after ${days} days.`)
}
</script>

<template>
  <div class="page">
    <section class="panel flex-1" aria-label="Rules">
      <div class="page-toolbar flex-wrap">
        <input v-model="search" type="search" class="input input-sm w-64" maxlength="200" placeholder="Search senders" aria-label="Search senders" />
        <select v-model="options.action" class="select select-sm w-44" aria-label="Rule">
          <option :value="null">All rules</option>
          <option value="trash">Bin everything</option>
          <option value="expire">Bin after some days</option>
          <option value="archive">Archive</option>
        </select>
        <select v-model="options.automatic" class="select select-sm w-44" aria-label="Automatic or not">
          <option :value="null">Automatic or not</option>
          <option :value="true">Automatic</option>
          <option :value="false">Not automatic</option>
        </select>
        <div class="flex-1" />
        <template v-if="page">
          <button v-if="page.total > page.automaticCount" class="btn btn-sm" data-testid="all-on" @click="askToTurnOn(null)">Make {{ narrowed ? 'these' : 'all' }} {{ formatCount(page.total - page.automaticCount) }} automatic…</button>
          <button v-if="page.automaticCount" class="btn btn-sm" data-testid="all-off" @click="setAutomatic(null, false)">Turn off {{ formatCount(page.automaticCount) }}</button>
        </template>
        <button class="btn btn-sm" data-testid="new-sound" @click="alertDialog?.open(null)"><AppIcon name="bell" :size="14" />New sound…</button>
        <button class="btn btn-primary btn-sm" data-testid="new-rule" @click="wideDialog?.open(null)"><AppIcon name="plus" :size="14" />New rule…</button>
      </div>
      <p class="px-4 pb-2 text-xs text-base-content/60">Automatic rules are carried out after each synchronisation; the rest wait for Carry out in the Cleanup Queue. Flagged email always stays.</p>

      <div v-if="page" class="page-body pb-3">
        <template v-if="page.wide.length">
          <h2 class="panel-title px-2.5 pt-1">Any sender <span class="text-xs font-normal text-base-content/60">Senders you have decided on in the Cleanup Queue follow that decision instead</span></h2>
          <p v-if="page.unlabelledCount && page.wide.some((r) => r.listsOnly)" class="px-2.5 py-1 text-xs text-base-content/70">{{ plural(page.unlabelledCount, 'message') }} not checked for mailing lists yet. <RouterLink to="/accounts" class="link">Synchronise the folder</RouterLink> to check them.</p>
          <table class="data-table table table-sm table-fixed">
            <thead>
              <tr><th>Rule</th><th class="w-32 text-right">Would move now</th><th class="w-28 text-center">Automatic</th><th class="w-20"><span class="sr-only">Change or remove</span></th></tr>
            </thead>
            <tbody>
              <tr v-for="r in page.wide" :key="r.id" class="hoverable" data-wide-rule>
                <td class="truncate" :title="describeRule(r)">{{ describeRule(r) }}</td>
                <td class="num" :class="{ 'text-base-content/40': !r.dueCount }">{{ formatCount(r.dueCount) }}</td>
                <td class="text-center"><input type="checkbox" class="toggle toggle-sm toggle-primary align-middle" :checked="r.automatic" :aria-label="`Automatic: ${describeRule(r)}`" @change="toggleWide(r, $event)" /></td>
                <td class="text-right whitespace-nowrap">
                  <button class="btn btn-ghost btn-xs btn-square" title="Change this rule" :aria-label="`Change: ${describeRule(r)}`" @click="wideDialog?.open(r)"><AppIcon name="edit" :size="14" /></button>
                  <button class="btn btn-ghost btn-xs btn-square" title="Remove this rule" :aria-label="`Remove: ${describeRule(r)}`" @click="removeWide(r)"><AppIcon name="close" :size="14" /></button>
                </td>
              </tr>
            </tbody>
          </table>
        </template>
        <template v-if="alerts.length">
          <h2 class="panel-title px-2.5" :class="page.wide.length ? 'pt-5' : 'pt-1'">Sounds <span class="text-xs font-normal text-base-content/60">{{ checks }}. Change this in <RouterLink to="/settings" class="link">Settings</RouterLink></span></h2>
          <table class="data-table table table-sm table-fixed">
            <thead>
              <tr><th>Subject contains</th><th class="w-48">Plays</th><th class="w-28 text-center">On</th><th class="w-20"><span class="sr-only">Change or remove</span></th></tr>
            </thead>
            <tbody>
              <tr v-for="a in alerts" :key="a.id" class="hoverable" data-alert>
                <td class="truncate" :title="a.contains">{{ a.contains }}</td>
                <td class="truncate">{{ SOUND_LABELS[a.sound] }}</td>
                <td class="text-center"><input type="checkbox" class="toggle toggle-sm toggle-primary align-middle" :checked="a.enabled" :aria-label="`Sound for ${a.contains}`" @change="saveAlert(a.id, { ...a, enabled: !a.enabled })" /></td>
                <td class="text-right whitespace-nowrap">
                  <button class="btn btn-ghost btn-xs btn-square" title="Change this sound" :aria-label="`Change the sound for ${a.contains}`" @click="alertDialog?.open(a)"><AppIcon name="edit" :size="14" /></button>
                  <button class="btn btn-ghost btn-xs btn-square" title="Remove this sound" :aria-label="`Remove the sound for ${a.contains}`" @click="removeAlert(a)"><AppIcon name="close" :size="14" /></button>
                </td>
              </tr>
            </tbody>
          </table>
        </template>
        <h2 v-if="page.wide.length || alerts.length" class="panel-title px-2.5 pt-5">One sender</h2>
        <table class="data-table table table-sm table-pin-rows table-fixed">
          <thead>
            <tr><th>Sender</th><th class="w-64">Rule</th><th class="w-32 text-right">Would move now</th><th class="w-28 text-center">Automatic</th><th class="w-20"><span class="sr-only">Remove</span></th></tr>
          </thead>
          <tbody>
            <tr v-if="!page.rows.length">
              <td colspan="5" class="py-8! text-center text-base-content/60">
                <template v-if="narrowed">No rules match.</template>
                <template v-else>No rules {{ page.wide.length ? 'about one sender ' : '' }}yet. Mark senders as Bin, Archive or Keep for a time in the <RouterLink to="/cleanup" class="link">Cleanup Queue</RouterLink>.</template>
              </td>
            </tr>
            <tr v-for="r in page.rows" :key="r.senderKey" class="hoverable" data-rule>
              <td :title="r.senderKey">
                <div class="flex items-center gap-2">
                  <Monogram :name="nameOf(r)" />
                  <span class="truncate">{{ nameOf(r) }} <span v-if="r.name" class="ml-1 text-xs text-base-content/60">{{ r.senderKey }}</span></span>
                </div>
              </td>
              <td>
                <label v-if="r.action === 'expire'" class="flex items-center gap-2">Bin after
                  <select class="select select-xs w-24" :value="r.keepDays" :aria-label="`Days to keep email from ${nameOf(r)}`" @change="setDays(r, $event)">
                    <option v-for="n in DAY_CHOICES" :key="n" :value="n">{{ n }} days</option>
                  </select>
                </label>
                <template v-else>{{ r.action === 'trash' ? 'Bin everything' : 'Archive from the inbox' }}</template>
              </td>
              <td class="num" :class="{ 'text-base-content/40': !r.dueCount }">{{ formatCount(r.dueCount) }}</td>
              <td class="text-center"><input type="checkbox" class="toggle toggle-sm toggle-primary align-middle" :checked="r.automatic" :aria-label="`Automatic for ${nameOf(r)}`" @change="toggle(r, $event)" /></td>
              <td class="text-right"><button class="btn btn-ghost btn-xs btn-square" title="Remove this rule and return the sender to review" :aria-label="`Remove the rule for ${nameOf(r)}`" @click="change(r, null, null, `${nameOf(r)} returned to review.`)"><AppIcon name="close" :size="14" /></button></td>
            </tr>
          </tbody>
        </table>
        <p v-if="page.total > page.rows.length" class="px-2.5 pt-2 text-xs text-base-content/60">Showing {{ formatCount(page.rows.length) }} of {{ formatCount(page.total) }}. Search to find others.</p>
      </div>
    </section>

    <dialog ref="confirmDialog" class="modal">
      <div v-if="pending" class="modal-box max-w-lg text-sm">
        <h3 class="text-base font-semibold">{{ pending.title }}</h3>
        <p v-if="pending.due" class="mt-2">The next synchronisation will move about {{ plural(pending.due, 'message') }} on your mail server, without asking again.</p>
        <p class="mt-2 text-base-content/70">Later email is handled after each synchronisation. Every automatic move is listed under Carry out in the Cleanup Queue, where you can put it back. Doing so turns automatic off for the rules that moved it.</p>
        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="confirmDialog?.close()">Cancel</button>
          <button class="btn btn-primary btn-sm" data-testid="confirm-automatic" @click="pending.turnOn()">Make automatic</button>
        </div>
      </div>
    </dialog>
    <AlertDialog ref="alertDialog" @saved="loadAlerts" />
    <WideRuleDialog ref="wideDialog" :unlabelled-count="page?.unlabelledCount ?? 0" @saved="load" />
  </div>
</template>
