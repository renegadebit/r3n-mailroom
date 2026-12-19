/** Entry point of the mail engine's utility process. */
import { readFileSync } from 'node:fs'
import { createImapEngine } from './imapEngine'
import { serveEngine } from './rpc'

// Set by the smoke test only, for its local server's self-signed certificate.
const testCa = process.env.R3N_SMOKE_TEST === '1' ? process.env.R3N_SMOKE_CA : undefined

const parent = process.parentPort
serveEngine(createImapEngine(testCa ? { ca: readFileSync(testCa, 'utf8') } : {}), {
  send: (message) => parent.postMessage(message),
  onMessage: (listener) => void parent.on('message', (event) => listener(event.data))
})
