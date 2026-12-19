// Generates the app icons from resources/r3n-mailroom-icon.svg.
//   npx electron scripts/make-icons.cjs
// Writes:
//   resources/icon.png  512x512, used as the window icon in development
//   resources/icon.ico  16–256px, PNG-compressed entries, for the Windows installer and exe
// Runs as an Electron main process: Chromium draws the SVG, so no image library is needed.
const { app, BrowserWindow, nativeImage } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const dir = join(__dirname, '..', 'resources')
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

/** An ICO file whose entries are PNGs (supported since Windows Vista). */
function ico(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)
  const directory = Buffer.alloc(16 * entries.length)
  let offset = 6 + directory.length
  entries.forEach(({ size, data }, i) => {
    const at = i * 16
    directory.writeUInt8(size >= 256 ? 0 : size, at) // 0 means 256
    directory.writeUInt8(size >= 256 ? 0 : size, at + 1)
    directory.writeUInt16LE(1, at + 4) // colour planes
    directory.writeUInt16LE(32, at + 6) // bits per pixel
    directory.writeUInt32LE(data.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, directory, ...entries.map((e) => e.data)])
}

app.whenReady().then(async () => {
  const svg = readFileSync(join(dir, 'r3n-mailroom-icon.svg')).toString('base64')
  const win = new BrowserWindow({ show: false })
  await win.loadURL('data:text/html,<title>icons</title>')
  const draw = async (size) => {
    const url = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const image = new Image(${size}, ${size})
      image.onerror = () => reject(new Error('Could not read the SVG'))
      image.onload = () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} })
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
        resolve(canvas.toDataURL('image/png'))
      }
      image.src = 'data:image/svg+xml;base64,${svg}'
    })`)
    return nativeImage.createFromDataURL(url).toPNG()
  }
  writeFileSync(join(dir, 'icon.png'), await draw(512))
  const entries = []
  for (const size of ICO_SIZES) entries.push({ size, data: await draw(size) })
  writeFileSync(join(dir, 'icon.ico'), ico(entries))
  console.log('Wrote resources/icon.png and resources/icon.ico')
  app.exit(0)
}).catch((err) => {
  console.error(err)
  app.exit(1)
})
