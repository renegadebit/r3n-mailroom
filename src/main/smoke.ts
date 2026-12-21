import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LATEST_SCHEMA_VERSION } from './db/migrate'
import { trayImage } from './tray'

/**
 * Smoke test (`npm run smoke`): drives the real window against the local IMAP server that
 * scripts/smoke.mjs starts, then exits with 0 (success) or 1. It covers what the unit tests
 * cannot: the preload bridge, the engine's utility process, OS credential encryption and files that must be in the package.
 */
export function runSmokeTest(win: BrowserWindow): void {
  const fail = (reason: string) => {
    console.error(`[smoke] FAIL: ${reason}`)
    app.exit(1)
  }
  const timer = setTimeout(() => fail('timed out'), 45_000)
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error(`[renderer] ${event.message}`)
  })
  win.webContents.on('did-fail-load', (_e, code, desc) => fail(`did-fail-load ${code} ${desc}`))
  win.webContents.on('render-process-gone', (_e, details) => fail(`renderer gone: ${details.reason}`))
  win.webContents.once('did-finish-load', async () => {
    try {
      const account = JSON.parse(process.env.R3N_SMOKE_ACCOUNT ?? 'null') as unknown
      const result = (await win.webContents.executeJavaScript(`(${inPage.toString()})(${JSON.stringify(account)})`)) as Awaited<ReturnType<typeof inPage>>
      console.log(`[smoke] ${JSON.stringify(result)}`)
      if (result.failure) return fail(result.failure)
      if (result.schemaVersion !== LATEST_SCHEMA_VERSION) return fail('schema not migrated')
      trayImage() // throws if the icon is missing
      const shots = process.env.R3N_SMOKE_SCREENSHOTS
      if (shots) {
        await win.webContents.executeJavaScript(`(${seedScreenshotData.toString()})()`)
        await takeScreenshots(win, shots)
      }
      clearTimeout(timer)
      console.log('[smoke] PASS')
      app.exit(0)
    } catch (err) {
      fail(String(err))
    }
  })
}

/** Runs inside the page, so it can only use what the page can. */
async function inPage(account: unknown) {
  const bridge = (globalThis as unknown as { r3n: { invoke(c: string, i?: unknown): Promise<any>; on(e: string, l: (p: any) => void): () => void } }).r3n
  const page = globalThis as unknown as { document: { querySelector(s: string): unknown }; require?: unknown; process?: unknown }
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const failed = (failure: string) => ({ failure, schemaVersion: 0, messages: 0, senders: 0 })

  for (let i = 0; !page.document.querySelector('[data-testid="app-shell"]'); i++) {
    if (i > 150) return failed('app shell did not render')
    await wait(100)
  }
  if (page.require !== undefined || page.process !== undefined) return failed('Node globals exposed to renderer')
  const info = await bridge.invoke('app:getInfo')
  if (!info.ok) return failed('app:getInfo failed')
  if ((await bridge.invoke('accounts:save', { name: '' })).error?.code !== 'VALIDATION') return failed('invalid input was not rejected')
  if ((await bridge.invoke('not:a-channel')).error?.code !== 'FORBIDDEN') return failed('unknown channel was not rejected')

  const wrong = await bridge.invoke('accounts:test', { ...(account as { test: object }).test, password: 'wrong' })
  if (wrong.error?.code !== 'CONNECTION') return failed(`wrong password gave ${JSON.stringify(wrong)}`)
  const saved = await bridge.invoke('accounts:save', (account as { save: object }).save)
  if (!saved.ok) return failed(`account not saved: ${saved.error.message}`)
  const folders = await bridge.invoke('folders:refresh', { accountId: saved.data.id })
  if (!folders.ok) return failed(`folders: ${folders.error.message}`)
  const inbox = folders.data.find((f: { path: string }) => f.path === 'INBOX')

  let finish: (status: any) => void = () => {}
  const finished = new Promise<any>((resolve) => (finish = resolve))
  const off = bridge.on('sync:progress', (s) => ['done', 'error', 'cancelled'].includes(s.state) && finish(s))
  await bridge.invoke('sync:start', { folderId: inbox.id })
  const status = await finished
  off()
  if (status.state !== 'done') return failed(`sync ${status.state}: ${status.error}`)

  const messages = await bridge.invoke('messages:list', {})
  const senders = await bridge.invoke('senders:list', {})
  if (messages.data?.total !== inbox.messageCount || !messages.data.total) return failed('synchronised messages do not match the server')
  if (!senders.data?.total) return failed('no senders')
  return { failure: null, schemaVersion: info.data.schemaVersion as number, messages: messages.data.total as number, senders: senders.data.total as number }
}

/** Example decisions only, in the smoke runner's disposable synthetic mailbox. Never moves mail. */
async function seedScreenshotData(): Promise<void> {
  const bridge = (globalThis as unknown as { r3n: { invoke(c: string, i: unknown): Promise<any> } }).r3n
  const invoke = async (channel: string, input: unknown) => {
    const result = await bridge.invoke(channel, input)
    if (!result.ok) throw new Error(`${channel}: ${result.error.message}`)
  }
  for (const [key, decision, keepDays] of [
    ['offers@shop.example', 'expire', 30],
    ['ci@builds.example', 'archive', null],
    ['ann@example.com', 'protect', null]
  ] as const) {
    await invoke('cleanup:decide', { filter: {}, key, decision, keepDays })
  }
  await invoke('rules:saveWide', { id: null, rule: { action: 'trash', listsOnly: true, readOnly: true, olderThanDays: 90, largerThanMb: null } })
  await invoke('alerts:save', { id: null, alert: { contains: 'Your parcel', sound: 'mail', enabled: true } })
}

async function takeScreenshots(win: BrowserWindow, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  win.showInactive() // hidden windows don't paint
  const js = (code: string) => win.webContents.executeJavaScript(code)
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  // The account was added over IPC, behind the interface's back.
  const reloaded = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
  win.webContents.reload()
  await reloaded
  await pause(1000)
  for (const theme of ['light', 'dark']) {
    await js(`document.documentElement.dataset.theme = 'r3n-${theme}'`)
    for (const route of ['', 'inbox', 'cleanup', 'senders', 'rules', 'accounts', 'settings']) {
      await js(`location.hash = '#/${route}'`)
      await pause(500)
      if (route === 'senders') {
        await js(`document.querySelector('tr[data-sender]')?.click()`)
        await pause(400)
      }
      writeFileSync(join(dir, `${theme}-${route || 'dashboard'}.png`), (await win.webContents.capturePage()).toPNG())
      if (route === 'accounts') {
        await js(`document.querySelector('[data-testid="add-account"]')?.click()`)
        await pause(300)
        writeFileSync(join(dir, `${theme}-account-dialog.png`), (await win.webContents.capturePage()).toPNG())
        await js(`document.querySelector('dialog[open]')?.close()`)
      }
    }
  }
}
