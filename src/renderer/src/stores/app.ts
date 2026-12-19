import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { AppInfo, AppSettings, ThemePreference } from '@shared/domain'
import type { SettingsUpdate } from '@shared/schemas'
import { call } from '../api'
import { useNotifications } from './notifications'

/** daisyUI theme names for each explicit preference ('system' follows the OS). */
const THEME_NAMES = { light: 'r3n-light', dark: 'r3n-dark' } as const

/** Persisted settings, theme and app information. */
export const useAppStore = defineStore('app', () => {
  const settings = ref<AppSettings | null>(null)
  const info = ref<AppInfo | null>(null)
  const notify = useNotifications()

  const sidebarCollapsed = computed(() => settings.value?.sidebarCollapsed ?? false)
  const theme = computed<ThemePreference>(() => settings.value?.theme ?? 'system')
  const messagesPerPage = computed(() => settings.value?.messagesPerPage ?? 100)

  function applyTheme(pref: ThemePreference) {
    const root = document.documentElement
    if (pref === 'system') {
      delete root.dataset.theme
      localStorage.removeItem('r3n.theme')
    } else {
      root.dataset.theme = THEME_NAMES[pref]
      localStorage.setItem('r3n.theme', pref)
    }
  }

  async function load() {
    const [s, i] = await Promise.all([call('settings:get'), call('app:getInfo')])
    settings.value = s
    info.value = i
    applyTheme(s.theme)
  }

  async function update(patch: SettingsUpdate) {
    const previous = settings.value
    if (previous) settings.value = { ...previous, ...patch } // optimistic
    if (patch.theme) applyTheme(patch.theme)
    try {
      settings.value = await call('settings:update', patch)
    } catch (err) {
      settings.value = previous
      if (previous) applyTheme(previous.theme)
      notify.error(err)
    }
  }

  return {
    settings,
    info,
    sidebarCollapsed,
    theme,
    messagesPerPage,
    load,
    update,
    toggleSidebar: () => update({ sidebarCollapsed: !sidebarCollapsed.value }),
    setTheme: (t: ThemePreference) => update({ theme: t })
  }
})
