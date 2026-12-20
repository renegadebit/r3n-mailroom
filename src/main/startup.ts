import { app } from 'electron'
import type { StartupState } from '@shared/domain'

/** Passed when Windows starts the app, so that it opens no window. */
export const HIDDEN_ARG = '--hidden'
/** The entry in Windows' startup list. resources/installer.nsh removes it by this name. */
const ENTRY_NAME = 'R3N Mailroom'

/** Only an installed copy can be registered: in development the exe is Electron itself. */
const available = process.platform === 'win32' && app.isPackaged

/** Windows keeps this setting, because the user can also change it in Task Manager. */
export function getStartup(): StartupState {
  return { available, enabled: available && app.getLoginItemSettings({ args: [HIDDEN_ARG] }).executableWillLaunchAtLogin }
}

export function setStartup(enabled: boolean): StartupState {
  if (available) app.setLoginItemSettings({ openAtLogin: enabled, enabled, name: ENTRY_NAME, args: [HIDDEN_ARG] })
  return getStartup()
}
