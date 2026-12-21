// Launches the built app in smoke-test mode against a throwaway database and a local
// in-memory IMAP server. The app adds an account, synchronises it and checks the result
// (see src/main/smoke.ts); it exits 0 on success.
//   R3N_SMOKE_SCREENSHOTS=<absolute folder>  also capture every screen in both themes
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateMessages, startImapServer } from '../tests/imapServer.mjs'

const require = createRequire(import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'r3n-mailroom-smoke-'))
const server = await startImapServer({ messages: generateMessages(450) })
const caFile = join(dir, 'ca.pem')
writeFileSync(caFile, server.ca)

const connection = { host: 'localhost', port: server.port, security: 'tls', username: server.username }
const env = {
  ...process.env,
  R3N_SMOKE_TEST: '1',
  R3N_SMOKE_CA: caFile,
  R3N_SMOKE_ACCOUNT: JSON.stringify({
    test: connection,
    save: { ...connection, name: process.env.R3N_SMOKE_SCREENSHOTS ? 'Demo mailbox' : 'Smoke test', email: 'me@example.com', password: server.password }
  }),
  R3N_DB_PATH: join(dir, 'smoke.sqlite')
}
// Even an empty ELECTRON_RUN_AS_NODE makes Electron behave as plain Node.
delete env.ELECTRON_RUN_AS_NODE

const packaged = process.argv.includes('--packaged')
const executable = packaged ? join(process.cwd(), 'release', 'win-unpacked', 'R3N Mailroom.exe') : require('electron')
const child = spawn(executable, [...(packaged ? [] : ['.']), `--user-data-dir=${join(dir, 'user-data')}`], { stdio: 'inherit', env })

const killer = setTimeout(() => {
  console.error('[smoke] FAIL: process timeout')
  child.kill()
}, 90_000)
async function finish(code) {
  clearTimeout(killer)
  await server.stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  process.exit(code)
}
child.on('error', (error) => {
  console.error(`[smoke] FAIL: ${error.message}`)
  void finish(1)
})
child.on('exit', (code) => void finish(code ?? 1))
