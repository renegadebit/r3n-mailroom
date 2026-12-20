import { Menu, nativeImage, Tray, type NativeImage } from 'electron'
import iconPath from '../../resources/icon.png?asset'

/** The icon at the sizes Windows uses for 100% to 200% scaling. */
export function trayImage(): NativeImage {
  const source = nativeImage.createFromPath(iconPath)
  // Electron gives an empty image for a missing file, which would show as a blank space.
  if (source.isEmpty()) throw new Error(`No usable image at ${iconPath}`)
  const image = nativeImage.createEmpty()
  for (const scaleFactor of [1, 1.25, 1.5, 2]) {
    const size = 16 * scaleFactor
    image.addRepresentation({ scaleFactor, width: size, height: size, buffer: source.resize({ width: size, height: size, quality: 'best' }).toPNG() })
  }
  return image
}

export function createTray(actions: { open(): void; checkNow(): void; quit(): void }) {
  // The caller must keep the result: a collected Tray disappears.
  const tray = new Tray(trayImage())
  tray.setToolTip('R3N Mailroom')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open R3N Mailroom', click: actions.open },
      { label: 'Check for new email now', click: actions.checkNow },
      { type: 'separator' },
      { label: 'Quit', click: actions.quit }
    ])
  )
  tray.on('click', actions.open)
  return {
    /** Explain where the app went when its window is first closed. */
    explain(): void {
      if (process.platform === 'win32') tray.displayBalloon({ title: 'Mailroom is still running', content: 'It keeps checking for new email. Right-click this icon to quit, or change this in Settings.' })
    },
    destroy: () => tray.destroy()
  }
}
export type AppTray = ReturnType<typeof createTray>
