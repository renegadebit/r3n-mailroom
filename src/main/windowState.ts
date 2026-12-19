import { readFileSync, writeFileSync } from 'node:fs'
import { screen, type BrowserWindow, type Rectangle } from 'electron'

export interface WindowState {
  bounds: Rectangle
  maximized: boolean
}

const DEFAULT: WindowState = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, maximized: false }

/** The saved window position, if it is still on a connected display; otherwise centred defaults. */
export function loadWindowState(file: string): { state: WindowState; centre: boolean } {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as WindowState
    const b = saved.bounds
    const valid = [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width >= 400 && b.height >= 300
    const visible = valid && screen.getAllDisplays().some((d) => {
      const a = d.workArea
      // At least a corner of the title bar must be on screen.
      return b.x + 100 > a.x && b.x < a.x + a.width - 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 50
    })
    if (visible) return { state: saved, centre: false }
  } catch {
    // no saved state yet, or unreadable: use defaults
  }
  return { state: DEFAULT, centre: true }
}

/** Remember the window's normal (unmaximised) bounds and whether it was maximised. */
export function trackWindowState(win: BrowserWindow, file: string): void {
  const save = () => {
    if (win.isDestroyed() || win.isMinimized()) return
    const state: WindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    try {
      writeFileSync(file, JSON.stringify(state))
    } catch {
      // not critical
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const debounced = () => {
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  }
  win.on('resize', debounced)
  win.on('move', debounced)
  win.on('maximize', save)
  win.on('unmaximize', save)
  win.on('close', save)
}
