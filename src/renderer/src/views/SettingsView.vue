<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AUTO_SYNC_MINUTES, type AutoSyncMinutes, type StartupState, type ThemePreference } from '@shared/domain'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'

const app = useAppStore()
const notify = useNotifications()
const themes: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Follow system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]
const open = (channel: 'app:openDataFolder' | 'app:openLogFolder') => void call(channel).catch(notify.error)

const startup = ref<StartupState | null>(null)
onMounted(() => call('app:getStartup').then((s) => (startup.value = s), notify.error))
async function setStartup(box: HTMLInputElement): Promise<void> {
  try {
    startup.value = await call('app:setStartup', { enabled: box.checked })
    if (startup.value.enabled !== box.checked) notify.error(new Error('Windows did not accept the change. Check Startup apps in Windows Settings.'))
  } catch (err) {
    notify.error(err)
  }
  box.checked = startup.value?.enabled ?? false
}
</script>

<template>
  <div class="page">
    <div class="min-h-0 max-w-3xl flex-1 space-y-1.5 overflow-auto text-sm">
      <section class="panel block p-4">
        <h2 class="mb-2 font-semibold">Appearance</h2>
        <div class="segmented">
          <button
            v-for="t in themes"
            :key="t.value"
            :aria-pressed="app.theme === t.value"
            @click="app.setTheme(t.value)"
          >
            {{ t.label }}
          </button>
        </div>
      </section>

      <section v-if="app.settings" class="panel block p-4">
        <h2 class="mb-2 font-semibold">New email</h2>
        <label class="flex items-center gap-3">Check for new email
          <select class="select select-sm w-48" :value="app.settings.autoSyncMinutes" @change="app.update({ autoSyncMinutes: Number(($event.target as HTMLSelectElement).value) as AutoSyncMinutes })">
            <option v-for="n in AUTO_SYNC_MINUTES" :key="n" :value="n">{{ n === 0 ? 'Only when I synchronise' : n === 60 ? 'Every hour' : `Every ${n} minutes` }}</option>
          </select>
        </label>
        <p class="mt-1 text-xs text-base-content/60">Also when Mailroom starts, in folders you have synchronised before. Only new email is read, plus a full check once a day. Automatic rules are carried out afterwards.</p>
        <label class="mt-3 flex cursor-pointer items-center gap-2">
          <input type="checkbox" class="checkbox checkbox-sm checkbox-primary" :checked="app.settings.keepInTray" @change="app.update({ keepInTray: ($event.target as HTMLInputElement).checked })" />
          Keep running in the notification area when the window is closed
        </label>
        <p class="mt-1 text-xs text-base-content/60">Click the icon beside the clock to open Mailroom again, or right-click it to quit.</p>
        <template v-if="startup && app.info?.platform === 'win32'">
          <label class="mt-3 flex items-center gap-2" :class="startup.available ? 'cursor-pointer' : 'text-base-content/60'">
            <input type="checkbox" class="checkbox checkbox-sm checkbox-primary" data-testid="startup" :disabled="!startup.available" :checked="startup.enabled" @change="setStartup($event.target as HTMLInputElement)" />
            Start with Windows, in the notification area
          </label>
          <p class="mt-1 text-xs text-base-content/60">{{ startup.available ? 'No window opens. New email is checked about a minute after you sign in.' : 'Only in the installed app. This copy runs from the project folder.' }}</p>
        </template>
      </section>

      <section class="panel block p-4">
        <h2 class="mb-2 font-semibold">Data</h2>
        <p class="mb-2 text-base-content/70">
          Accounts and message details are stored in one SQLite database on this computer. Passwords are encrypted by your operating system, so a copy of the database cannot be used to sign in elsewhere.
        </p>
        <table v-if="app.info" class="table table-sm w-auto">
          <tbody>
            <tr><th class="font-normal text-base-content/70">Database</th><td class="font-mono text-xs break-all">{{ app.info.databasePath }}</td></tr>
            <tr><th class="font-normal text-base-content/70">Schema version</th><td>{{ app.info.schemaVersion }} / {{ app.info.latestSchemaVersion }}</td></tr>
          </tbody>
        </table>
        <div class="mt-2 flex gap-2">
          <button class="btn btn-sm" @click="open('app:openDataFolder')"><AppIcon name="folder" /> Open data folder</button>
          <button class="btn btn-sm" title="The log records errors to help diagnose problems. It never contains passwords or email." @click="open('app:openLogFolder')"><AppIcon name="folder" /> Open log folder</button>
        </div>
      </section>

      <section class="panel block p-4">
        <h2 class="mb-2 font-semibold">Keyboard shortcuts</h2>
        <table class="table table-xs w-auto">
          <tbody>
            <tr><td><kbd class="kbd kbd-sm">Alt</kbd> + <kbd class="kbd kbd-sm">1…7</kbd></td><td>Go to a section</td></tr>
            <tr><td><kbd class="kbd kbd-sm">Ctrl</kbd> + <kbd class="kbd kbd-sm">B</kbd></td><td>Show or hide the sidebar</td></tr>
            <tr><td><kbd class="kbd kbd-sm">Ctrl</kbd> + <kbd class="kbd kbd-sm">F</kbd></td><td>Search the Inbox</td></tr>
            <tr><td><kbd class="kbd kbd-sm">K</kbd> <kbd class="kbd kbd-sm">D</kbd> <kbd class="kbd kbd-sm">P</kbd> <kbd class="kbd kbd-sm">A</kbd> <kbd class="kbd kbd-sm">B</kbd></td><td>Cleanup Queue: keep, keep for some days, protect, archive or bin</td></tr>
            <tr><td><kbd class="kbd kbd-sm">Ctrl</kbd> + <kbd class="kbd kbd-sm">Z</kbd></td><td>Cleanup Queue: undo</td></tr>
          </tbody>
        </table>
      </section>

      <section v-if="app.info" class="px-4 py-2 text-xs text-base-content/60">
        {{ app.info.appName }} {{ app.info.version }} · Electron {{ app.info.electronVersion }} · {{ app.info.platform }} · Free software under GPL-3.0-or-later
      </section>
    </div>
  </div>
</template>
