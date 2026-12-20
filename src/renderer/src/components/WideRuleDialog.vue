<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { WideRule, WideRuleFields, WideRuleTrial } from '@shared/domain'
import { call } from '../api'
import { useDebounced } from '../composables/useDebounced'
import { useNotifications } from '../stores/notifications'
import { formatCount, formatSize } from '../utils/format'
import { describeRule } from '../utils/rules'

/** Adds or changes a rule that is not about one sender, showing what it would move. */
defineProps<{ unlabelledCount: number }>()
const emit = defineEmits<{ saved: [] }>()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const id = ref<number | null>(null)
const saving = ref(false)
/** An emptied number field holds ''. */
const form = reactive({ action: 'trash' as WideRuleFields['action'], listsOnly: true, readOnly: false, days: 90 as number | '', mb: '' as number | '' })

const within = (n: number | '', max: number) => n === '' || (Number.isInteger(n) && n >= 1 && n <= max)
/** Null while the form does not describe a rule. */
const rule = computed<WideRuleFields | null>(() => {
  if (!within(form.days, 3650) || !within(form.mb, 1000)) return null
  const fields: WideRuleFields = { action: form.action, listsOnly: form.listsOnly, readOnly: form.readOnly, olderThanDays: form.days || null, largerThanMb: form.mb || null }
  return fields.listsOnly || fields.readOnly || fields.olderThanDays || fields.largerThanMb ? fields : null
})

const trial = ref<WideRuleTrial | null>(null)
const opened = ref(false)
/** The rule as text, so that only a real change counts again. Empty when there is nothing to count. */
const described = computed(() => (opened.value && rule.value ? JSON.stringify(rule.value) : ''))
const settled = useDebounced(described)
watch(described, () => (trial.value = null))
watch([settled, described], async ([text, now]) => {
  if (!text || text !== now) return
  try {
    const found = await call('rules:tryWide', JSON.parse(text) as WideRuleFields)
    if (text === described.value) trial.value = found
  } catch (err) {
    notify.error(err)
  }
})

function open(existing: WideRule | null) {
  id.value = existing?.id ?? null
  Object.assign(form, existing
    ? { action: existing.action, listsOnly: existing.listsOnly, readOnly: existing.readOnly, days: existing.olderThanDays ?? '', mb: existing.largerThanMb ?? '' }
    : { action: 'trash', listsOnly: true, readOnly: false, days: 90, mb: '' })
  opened.value = true
  dialog.value?.showModal()
}
defineExpose({ open })

async function save() {
  if (!rule.value || saving.value) return
  saving.value = true
  try {
    await call('rules:saveWide', { id: id.value, rule: rule.value })
    dialog.value?.close()
    notify.success('Rule saved. Preview it with Carry out in the Cleanup Queue, or make it automatic.')
    emit('saved')
  } catch (err) {
    notify.error(err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="modal" @close="opened = false">
    <form class="modal-box max-w-lg text-sm" novalidate @submit.prevent="save">
      <h3 class="text-base font-semibold">{{ id === null ? 'New rule' : 'Change rule' }} for any sender</h3>
      <div class="mt-3 space-y-2.5">
        <label class="flex items-center gap-2">
          <select v-model="form.action" class="select select-sm w-32" aria-label="What to do">
            <option value="trash">Bin</option>
            <option value="archive">Archive</option>
          </select>
          email that is all of these:
        </label>
        <label class="flex items-center gap-2"><input v-model="form.listsOnly" type="checkbox" class="checkbox checkbox-sm checkbox-primary" /> From a mailing list</label>
        <label class="flex items-center gap-2"><input v-model="form.readOnly" type="checkbox" class="checkbox checkbox-sm checkbox-primary" /> Read</label>
        <label class="flex items-center gap-2"><span class="w-24">Older than</span><input v-model.number="form.days" type="number" min="1" max="3650" step="1" class="input input-sm w-24" placeholder="any" /> days</label>
        <label class="flex items-center gap-2"><span class="w-24">Larger than</span><input v-model.number="form.mb" type="number" min="1" max="1000" step="1" class="input input-sm w-24" placeholder="any" /> MB</label>
      </div>
      <div class="mt-4 min-h-10" role="status">
        <p v-if="!rule" class="text-base-content/70">Choose at least one condition, with whole numbers up to 3,650 days and 1,000 MB.</p>
        <template v-else>
          <p class="font-medium">{{ describeRule(rule) }}</p>
          <p class="text-base-content/70 tabular-nums" data-testid="trial">
            <template v-if="!trial">Counting…</template>
            <template v-else-if="trial.messageCount">Would move {{ formatCount(trial.messageCount) }} message{{ trial.messageCount === 1 ? '' : 's' }} from {{ formatCount(trial.senderCount) }} sender{{ trial.senderCount === 1 ? '' : 's' }} now, {{ formatSize(trial.totalSize) }}.</template>
            <template v-else>Nothing to move now.</template>
          </p>
        </template>
      </div>
      <p v-if="form.listsOnly && unlabelledCount" class="mt-1 text-warning">{{ formatCount(unlabelledCount) }} message{{ unlabelledCount === 1 ? ' has' : 's have' }} not been checked for mailing lists yet, so the real number may be higher. Synchronise the folder in Accounts to check them.</p>
      <p class="mt-2 text-base-content/70">Flagged email stays, and senders you have decided on are left to that decision. Saving moves nothing.<template v-if="id !== null"> A changed rule has to be made automatic again.</template></p>
      <div class="modal-action">
        <button type="button" class="btn btn-ghost btn-sm" @click="dialog?.close()">Cancel</button>
        <button class="btn btn-primary btn-sm" data-testid="save-rule" :disabled="!rule || saving">Save rule</button>
      </div>
    </form>
  </dialog>
</template>
