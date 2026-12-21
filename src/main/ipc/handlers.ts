import type { AlertSound, AppInfo, StartupState } from '@shared/domain'
import type { AppContext } from '../context'
import type { HandlerMap } from './registry'

export interface HostServices {
  getAppInfo(): AppInfo
  openDataFolder(): Promise<void>
  openLogFolder(): Promise<void>
  getStartup(): StartupState
  setStartup(enabled: boolean): StartupState
  /** Shows a notification with this sound. */
  testSound(sound: AlertSound): Promise<void>
  logRendererError(report: { source: string; message: string; stack: string | null }): void
}

/** One handler per channel; the HandlerMap type makes a missing channel a compile error. */
export function createHandlers({ repos, services }: AppContext, host: HostServices): HandlerMap {
  return {
    'app:getInfo': () => host.getAppInfo(),
    'app:openDataFolder': () => host.openDataFolder(),
    'app:openLogFolder': () => host.openLogFolder(),
    'app:logError': (report) => host.logRendererError(report),
    'app:getStartup': () => host.getStartup(),
    'app:setStartup': ({ enabled }) => host.setStartup(enabled),
    'settings:get': () => repos.settings.getAll(),
    'settings:update': (patch) => repos.settings.update(patch),
    'dashboard:summary': () => repos.dashboard.summary(),
    'accounts:list': () => services.accounts.list(),
    'accounts:save': (input) => services.accounts.save(input),
    'accounts:test': (input) => services.accounts.test(input),
    'accounts:delete': ({ id }) => services.accounts.delete(id),
    'folders:list': ({ accountId }) => services.accounts.listFolders(accountId),
    'folders:refresh': ({ accountId }) => services.accounts.refreshFolders(accountId),
    'sync:start': ({ folderId }) => services.sync.start(folderId),
    'sync:cancel': ({ folderId }) => services.sync.cancel(folderId),
    'sync:status': () => services.sync.status(),
    'messages:list': (query) => repos.messages.query(query),
    'senders:list': (query) => repos.messages.senders(query),
    'cleanup:list': (query) => repos.cleanup.list(query),
    'cleanup:totals': () => repos.cleanup.totals(),
    'cleanup:age': (query) => repos.cleanup.age(query),
    'cleanup:decide': ({ filter, key, decision, keepDays }) => {
      services.cleanup.assertIdle()
      return repos.cleanup.decide(filter, key, decision, keepDays)
    },
    'cleanup:restore': (entries) => {
      services.cleanup.assertIdle()
      repos.cleanup.restore(entries)
    },
    'cleanup:plan': ({ actions }) => services.cleanup.plan(actions),
    'cleanup:start': (input) => services.cleanup.start(input),
    'cleanup:stop': () => services.cleanup.stop(),
    'cleanup:status': () => services.cleanup.status(),
    'cleanup:runs': () => services.cleanup.runs(),
    'cleanup:putBack': ({ runId }) => services.cleanup.restore(runId),
    'rules:list': (filter) => repos.rules.list(filter),
    'rules:setAutomatic': ({ filter, senderKey, automatic }) => repos.rules.setAutomatic(filter, senderKey, automatic),
    'rules:tryWide': (rule) => services.cleanup.tryRule(rule),
    'rules:saveWide': ({ id, rule }) => repos.wideRules.save(id, rule),
    'rules:deleteWide': ({ id }) => repos.wideRules.remove(id),
    'rules:setWideAutomatic': ({ id, automatic }) => repos.wideRules.setAutomatic(id, automatic),
    'alerts:list': () => repos.alerts.all(),
    'alerts:save': ({ id, alert }) => repos.alerts.save(id, alert),
    'alerts:delete': ({ id }) => repos.alerts.remove(id),
    'alerts:test': ({ sound }) => host.testSound(sound)
  }
}
