import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell, type WebContents } from 'electron'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IPC_CHANNELS, type IpcEventName, type IpcEvents } from '@shared/ipc/channels'
import { createAppContext, type AppContext } from './context'
import { openDatabase, type Db } from './db/connection'
import { getSchemaVersion, LATEST_SCHEMA_VERSION } from './db/migrate'
import { createProcessEngine } from './engine/processEngine'
import type { MailEngine } from './engine/types'
import { createHandlers } from './ipc/handlers'
import { dispatch } from './ipc/registry'
import { createLogger, type Logger } from './log'
import { osCipher } from './osCipher'
import { runSmokeTest } from './smoke'
import { getStartup, HIDDEN_ARG, setStartup } from './startup'
import { showToast } from './toast'
import { createTray, type AppTray } from './tray'
import { loadWindowState, trackWindowState } from './windowState'

const here = fileURLToPath(new URL('.', import.meta.url))
const isSmokeTest = process.env.R3N_SMOKE_TEST === '1'
/** Started by Windows at sign-in: show the notification area icon only. */
const startHidden = !isSmokeTest && process.argv.includes(HIDDEN_ARG)
const NETWORK_WAIT_MS = 60_000
const rendererUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL

let db: Db | null = null
let mainWindow: BrowserWindow | null = null
let engine: MailEngine | null = null
let context: AppContext | null = null
let tray: AppTray | null = null

function databasePath(): string {
  return process.env.R3N_DB_PATH || join(app.getPath('userData'), 'r3n-mailroom.sqlite')
}

/** Logs and window state live beside the database (the data folder by default). */
const dataDir = () => dirname(databasePath())
const logDir = () => join(dataDir(), 'logs')

const logger: Logger = createLogger(logDir(), { echo: isSmokeTest || !app.isPackaged })
process.on('uncaughtException', (err) => logger.error('Uncaught exception in main process', err))
process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection in main process', reason))

/** Only accept IPC from our own renderer, never from navigated or embedded content. */
function isTrustedSender(sender: WebContents, frameUrl: string | undefined): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || sender.id !== mainWindow.webContents.id || !frameUrl) return false
  if (rendererUrl) return frameUrl.startsWith(rendererUrl)
  return frameUrl.startsWith('file://')
}

function notifyRenderer<E extends IpcEventName>(event: E, payload: IpcEvents[E]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(event, payload)
}

async function openFolder(path: string): Promise<void> {
  const problem = await shell.openPath(path)
  if (problem) logger.warn(`Could not open folder: ${problem}`)
}

function registerIpc(database: Db): void {
  engine = createProcessEngine(join(here, 'mailEngine.js'), logger)
  context = createAppContext(database, {
    engine,
    cipher: osCipher,
    logger,
    onSyncProgress: (status) => notifyRenderer('sync:progress', status),
    onCleanupProgress: (status) => notifyRenderer('cleanup:progress', status),
    onRing: ({ sound, sender, subject, others }) => {
      const lines = others ? [subject, `and ${others} more`] : [subject]
      showToast({ title: sender || 'New email', lines, sound, onClick: openWindow }).catch((err: unknown) => logger.error('A sound alert failed', err))
    }
  })
  const handlers = createHandlers(context, {
    getAppInfo: () => ({
      appName: 'R3N Mailroom',
      version: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      databasePath: databasePath(),
      schemaVersion: getSchemaVersion(database),
      latestSchemaVersion: LATEST_SCHEMA_VERSION
    }),
    openDataFolder: () => openFolder(dataDir()),
    openLogFolder: () => openFolder(logDir()),
    getStartup,
    setStartup,
    testSound: (sound) => showToast({ title: 'R3N Mailroom', lines: ['This is how new email will sound.'], sound, onClick: openWindow }),
    logRendererError: (report) => logger.error(`Renderer: ${report.source}: ${report.message}`, report.stack ?? undefined)
  })

  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(channel, (event, input: unknown) => {
      if (!isTrustedSender(event.sender, event.senderFrame?.url)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'Untrusted sender' } }
      }
      return dispatch(handlers, channel, input, logger)
    })
  }
}

function createWindow(): BrowserWindow {
  const stateFile = join(dataDir(), 'window-state.json')
  const { state, centre } = isSmokeTest ? loadWindowState('') : loadWindowState(stateFile)
  const win = new BrowserWindow({
    ...(centre ? { width: state.bounds.width, height: state.bounds.height, center: true } : state.bounds),
    // In development the exe has Electron's icon, so set ours; packaged builds use the exe icon.
    ...(app.isPackaged ? {} : { icon: join(here, '../../resources/icon.png') }),
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: 'R3N Mailroom',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#060505' : '#e7e6e6',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  win.once('ready-to-show', () => {
    if (isSmokeTest) return
    if (state.maximized) win.maximize()
    win.show()
  })
  if (!isSmokeTest) trackWindowState(win, stateFile)

  win.webContents.on('render-process-gone', (_event, details) => {
    logger.error(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`)
    if (!isSmokeTest && details.reason !== 'clean-exit' && !win.isDestroyed()) win.reload()
  })
  win.on('unresponsive', () => logger.warn('Window became unresponsive'))

  // The app shows untrusted mail and never needs to open or navigate to anything.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (rendererUrl && url.startsWith(rendererUrl)) return
    event.preventDefault()
  })

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  if (rendererUrl) void win.loadURL(rendererUrl)
  else void win.loadFile(join(here, '../renderer/index.html'))

  return win
}

/** Bring the window back, or make a new one if it was closed to the notification area. */
function openWindow(): void {
  if (!mainWindow) {
    mainWindow = createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

// Windows shows notifications only for a known app: this is the `appId` the installer gives the shortcut.
if (process.platform === 'win32') app.setAppUserModelId('uk.r3n.mailroom')

if (!isSmokeTest && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    if (context && !argv.includes(HIDDEN_ARG)) openWindow()
  })

  void app.whenReady().then(() => {
    try {
      db = openDatabase(databasePath())
    } catch (err) {
      logger.error('Failed to open database', err)
      if (!isSmokeTest) dialog.showErrorBox('R3N Mailroom could not open its database', err instanceof Error ? err.message : String(err))
      app.exit(1)
      return
    }
    logger.info(`Starting R3N Mailroom ${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform}), schema ${getSchemaVersion(db)}`)
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    registerIpc(db)
    if (!startHidden) mainWindow = createWindow()
    if (isSmokeTest) runSmokeTest(mainWindow!)
    else {
      try {
        tray = createTray({ open: openWindow, checkNow: () => void context?.services.autoSync.checkNow(), quit: () => app.quit() })
      } catch (err) {
        // Without an icon there would be no way back, so closing the window then quits.
        logger.error('The notification area icon could not be created', err)
        if (startHidden) openWindow()
      }
      context?.services.autoSync.start(startHidden ? NETWORK_WAIT_MS : 0)
    }

    app.on('activate', () => {
      openWindow()
    })
  })

  let quitting = false
  // The window is really closed, not hidden, so nothing but the main process stays in memory.
  app.on('window-all-closed', () => {
    const settings = context?.repos.settings
    if (!quitting && tray && settings?.getAll().keepInTray) {
      if (!settings.getAll().trayExplained) {
        tray.explain()
        settings.update({ trayExplained: true })
      }
    } else if (process.platform !== 'darwin' || quitting) app.quit()
  })

  // Let a synchronisation or move finish its current batch before the database closes.
  let stopped = false
  app.on('before-quit', (event) => {
    quitting = true
    if (stopped || !context) return
    event.preventDefault()
    // Longer than a batch normally takes: an interrupted move could not be put back from here.
    const giveUp = new Promise<void>((resolve) => setTimeout(resolve, context!.services.cleanup.status()?.state === 'running' ? 15_000 : 3000))
    context.services.autoSync.stop()
    context.services.cleanup.shutDown()
    void Promise.race([context.services.sync.stopAll(), giveUp]).finally(() => {
      stopped = true
      app.quit()
    })
  })
  app.on('will-quit', () => {
    tray?.destroy()
    engine?.close()
    db?.close()
    db = null
  })
}
