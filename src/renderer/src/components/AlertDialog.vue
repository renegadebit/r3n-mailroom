<script setup lang="ts">
import { reactive, ref } from 'vue'
import type { AlertSound, SoundAlert } from '@shared/domain'
import { call } from '../api'
import { useNotifications } from '../stores/notifications'
import { SOUND_LABELS } from '../utils/rules'

/** Adds or changes a sound that plays when the subject of new email contains some text. */
const emit = defineEmits<{ saved: [] }>()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const id = ref<number | null>(null)
const busy = ref(false)
const form = reactive({ contains: '', sound: 'mail' as AlertSound, enabled: true })

function open(existing: SoundAlert | null) {
  id.value = existing?.id ?? null
  Object.assign(form, existing ? { contains: existing.contains, sound: existing.sound, enabled: existing.enabled } : { contains: '', sound: 'mail', enabled: true })
  dialog.value?.showModal()
}
defineExpose({ open })

async function attempt(request: () => Promise<unknown>): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  try {
    await request()
    return true
  } catch (err) {
    notify.error(err)
    return false
  } finally {
    busy.value = false
  }
}

const test = () => attempt(() => call('alerts:test', { sound: form.sound }))

async function save() {
  if (!form.contains.trim()) return
  if (!(await attempt(() => call('alerts:save', { id: id.value, alert: { ...form } })))) return
  dialog.value?.close()
  emit('saved')
}
</script>

<template>
  <dialog ref="dialog" class="modal">
    <form class="modal-box max-w-lg text-sm" novalidate @submit.prevent="save">
      <h3 class="text-base font-semibold">{{ id === null ? 'New sound' : 'Change sound' }}</h3>
      <div class="mt-3 space-y-2.5">
        <label class="flex items-center gap-2"><span class="w-32">Subject contains</span><input v-model="form.contains" type="text" class="input input-sm flex-1" maxlength="200" placeholder="for example: invoice" /></label>
        <div class="flex items-center gap-2">
          <label class="flex items-center gap-2"><span class="w-32">Play</span>
            <select v-model="form.sound" class="select select-sm w-52">
              <option v-for="(label, sound) in SOUND_LABELS" :key="sound" :value="sound">{{ label }}</option>
            </select>
          </label>
          <button type="button" class="btn btn-sm" data-testid="test-sound" :disabled="busy" @click="test">Test</button>
        </div>
      </div>
      <p class="mt-4 text-base-content/70">A Windows notification appears with the sound, showing the sender and subject. Capital letters make no difference. Windows mutes it while Do not disturb is on.</p>
      <div class="modal-action">
        <button type="button" class="btn btn-ghost btn-sm" @click="dialog?.close()">Cancel</button>
        <button class="btn btn-primary btn-sm" data-testid="save-sound" :disabled="!form.contains.trim() || busy">Save sound</button>
      </div>
    </form>
  </dialog>
</template>
