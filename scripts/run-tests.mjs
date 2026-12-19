// Runs Vitest inside Electron's bundled Node runtime (ELECTRON_RUN_AS_NODE) so that
// native modules rebuilt for Electron (better-sqlite3) load in tests exactly as in the app.
//
// On Windows the working directory can arrive with a lowercase drive letter ("d:\...",
// common in VS Code terminals). Node treats "d:/x/vitest" and "D:/x/vitest" as different
// ES modules, so Vitest gets loaded twice and every suite fails with "Vitest failed to
// find the current suite". We therefore always run from the canonical project path with
// an upper-case drive letter.
import { spawn } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const electron = require('electron')

const canonical = (p) => realpathSync.native(p).replace(/^[a-z]:/, (d) => d.toUpperCase())
const root = canonical(fileURLToPath(new URL('..', import.meta.url)))
const vitest = canonical(fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)))

const child = spawn(electron, [vitest, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', INIT_CWD: root, PWD: root }
})
child.on('exit', (code) => process.exit(code ?? 1))
