// Render the final suite icons and actual small-size previews using Chromium canvas.
// Run with ELECTRON_RUN_AS_NODE unset: npx electron scripts/preview-icon-concepts.cjs
const { app, BrowserWindow, nativeImage } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = join(__dirname, '..', 'resources', 'icon-concepts')
const concepts = [
  ['../r3n-mailroom-icon.svg', 'R3N MAILROOM', 'Incoming mail / sorting trays'],
  ['../../../r3n-ledger/resources/r3n-ledger-icon.svg', 'R3N LEDGER', 'Bookkeeping / bound ledger']
].map(([file, title, description]) => ({ title, description, url: 'data:image/svg+xml;base64,' + readFileSync(join(dir, file)).toString('base64') }))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('data:text/html,<title>Icon concepts</title>')
  const url = await win.webContents.executeJavaScript(`(async () => {
    const concepts = ${JSON.stringify(concepts)}
    const canvas = document.createElement('canvas')
    canvas.width = 824; canvas.height = 590
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#1b1b1e'; ctx.fillRect(0, 0, 824, 590)
    ctx.fillStyle = '#f3f3f4'; ctx.font = 'bold 24px Arial'; ctx.fillText('R3N OFFICE SUITE', 48, 62)
    ctx.fillStyle = '#9b9ba3'; ctx.font = '14px Arial'; ctx.fillText('Final vector icons / shared geometry and palette', 48, 90)
    for (const [i, concept] of concepts.entries()) {
      const x = 48 + i * 376
      ctx.fillStyle = '#242427'; ctx.beginPath(); ctx.roundRect(x, 122, 352, 386, 20); ctx.fill()
      const image = new Image(); image.src = concept.url; await image.decode()
      ctx.drawImage(image, x + 66, 140, 220, 220)
      ctx.textAlign = 'center'; ctx.fillStyle = '#f3f3f4'; ctx.font = 'bold 15px Arial'; ctx.fillText(concept.title, x + 176, 394)
      ctx.fillStyle = '#9b9ba3'; ctx.font = '14px Arial'; ctx.fillText(concept.description, x + 176, 418)
      for (const [j, size] of [16, 24, 32].entries()) {
        const sx = x + 65 + j * 78
        ctx.drawImage(image, sx, 460 - size / 2, size, size)
        ctx.textAlign = 'left'; ctx.font = '11px Arial'; ctx.fillText(String(size), sx + size + 6, 464)
      }
    }
    ctx.textAlign = 'left'; ctx.fillStyle = '#9b9ba3'; ctx.font = '12px Arial'
    ctx.fillText('Editable SVG concepts / small previews at 16, 24 and 32 pixels', 48, 550)
    return canvas.toDataURL('image/png')
  })()`)
  writeFileSync(join(dir, 'suite-preview.png'), nativeImage.createFromDataURL(url).toPNG())
  console.log('Wrote resources/icon-concepts/suite-preview.png')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
