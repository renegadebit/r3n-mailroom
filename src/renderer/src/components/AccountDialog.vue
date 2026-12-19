<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type { Account, ConnectionSecurity } from '@shared/domain'
import { call, errorMessage } from '../api'

const emit = defineEmits<{ saved: [account: Account, isNew: boolean] }>()

const DEFAULT_PORTS: Record<ConnectionSecurity, number> = { tls: 993, starttls: 143 }
const blank = () => ({ name: '', email: '', host: '', port: 993, security: 'tls' as ConnectionSecurity, username: '', password: '' })

const dialog = ref<HTMLDialogElement>()
const form = reactive(blank())
const editing = ref<Account | null>(null)
const busy = ref<'' | 'test' | 'save'>('')
const result = ref<{ ok: boolean; text: string } | null>(null)
/** Ignores the answer to a test that was started before the dialog was closed and reopened. */
let session = 0

const movesMailbox = computed(() => editing.value !== null && (form.host.trim().toLowerCase() !== editing.value.host || form.username.trim() !== editing.value.username))
const needsPassword = computed(() => !editing.value?.hasPassword || movesMailbox.value)

function open(account?: Account) {
  session++
  editing.value = account ?? null
  Object.assign(form, blank())
  if (account) {
    const { name, email, host, port, security, username } = account
    Object.assign(form, { name, email, host, port, security, username })
  }
  busy.value = ''
  result.value = null
  dialog.value?.showModal()
}
defineExpose({ open })

function onClosed() {
  session++
  form.password = ''
}

/** Most servers use the address as the username, so follow it until the username is edited. */
function onEmail(event: Event) {
  const next = (event.target as HTMLInputElement).value
  if (!form.username || form.username === form.email) form.username = next
  form.email = next
}

function onSecurity(event: Event) {
  const next = (event.target as HTMLSelectElement).value as ConnectionSecurity
  if (form.port === DEFAULT_PORTS[form.security]) form.port = DEFAULT_PORTS[next]
  form.security = next
}

const connection = () => ({
  id: editing.value?.id,
  host: form.host,
  port: form.port,
  security: form.security,
  username: form.username,
  password: form.password || undefined
})

async function test() {
  const current = session
  busy.value = 'test'
  result.value = null
  try {
    const r = await call('accounts:test', connection())
    if (current === session) result.value = { ok: true, text: `Connected securely and signed in. ${r.folderCount} folders found (${(r.durationMs / 1000).toFixed(1)} s).` }
  } catch (err) {
    if (current === session) result.value = { ok: false, text: errorMessage(err) }
  } finally {
    if (current === session) busy.value = ''
  }
}

async function save() {
  busy.value = 'save'
  result.value = null
  try {
    const account = await call('accounts:save', { ...connection(), name: form.name, email: form.email })
    const isNew = editing.value === null
    dialog.value?.close()
    emit('saved', account, isNew)
  } catch (err) {
    result.value = { ok: false, text: errorMessage(err) }
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <dialog ref="dialog" class="modal" @close="onClosed">
    <form class="modal-box max-w-lg" @submit.prevent="save">
      <h3 class="mb-3 font-semibold">{{ editing ? 'Edit account' : 'Add account' }}</h3>
      <div class="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <label class="flex flex-col gap-1">Display name
          <input v-model="form.name" class="input input-sm w-full" required maxlength="120" placeholder="Personal" autofocus />
        </label>
        <label class="flex flex-col gap-1">Email address
          <input :value="form.email" type="email" class="input input-sm w-full" required maxlength="320" placeholder="you@example.com" @input="onEmail" />
        </label>
        <label class="col-span-2 flex flex-col gap-1">IMAP server
          <input v-model="form.host" class="input input-sm w-full" required maxlength="253" placeholder="imap.example.com" spellcheck="false" />
        </label>
        <label class="flex flex-col gap-1">Security
          <select :value="form.security" class="select select-sm w-full" @change="onSecurity">
            <option value="tls">TLS (recommended)</option>
            <option value="starttls">STARTTLS, required</option>
          </select>
        </label>
        <label class="flex flex-col gap-1">Port
          <input v-model.number="form.port" type="number" class="input input-sm w-full tabular-nums" required min="1" max="65535" />
        </label>
        <label class="flex flex-col gap-1">Username
          <input v-model="form.username" class="input input-sm w-full" required maxlength="320" autocomplete="off" spellcheck="false" />
        </label>
        <label class="flex flex-col gap-1">Password
          <input
            v-model="form.password"
            type="password"
            class="input input-sm w-full"
            :required="needsPassword"
            maxlength="1024"
            autocomplete="new-password"
            :placeholder="needsPassword ? '' : 'Unchanged'"
          />
        </label>
      </div>
      <p class="mt-2 text-xs text-base-content/60">
        If your provider uses two-step sign-in, enter an application-specific password. Passwords are encrypted by your operating system and never leave this computer except to sign in to this server.
      </p>
      <div v-if="movesMailbox" role="alert" class="alert alert-warning alert-soft mt-3 py-2 text-sm">
        Changing the server or username clears this account's locally stored messages. Synchronise again afterwards. Nothing changes on the server.
      </div>
      <div v-if="result" role="status" class="alert alert-soft mt-3 py-2 text-sm" :class="result.ok ? 'alert-success' : 'alert-error'">
        <span class="whitespace-pre-line">{{ result.text }}</span>
      </div>
      <div class="modal-action">
        <button type="button" class="btn btn-sm mr-auto" :disabled="busy !== '' || !form.host || !form.username || (needsPassword && !form.password)" @click="test">
          <span v-if="busy === 'test'" class="loading loading-spinner loading-xs" /> Test connection
        </button>
        <button type="button" class="btn btn-sm" @click="dialog?.close()">Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm" :disabled="busy !== ''">Save</button>
      </div>
    </form>
  </dialog>
</template>
