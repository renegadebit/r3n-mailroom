import { utilityProcess, type UtilityProcess } from 'electron'
import type { Logger } from '../log'
import { connectEngine, type EngineConnection } from './rpc'
import type { MailEngine } from './types'

/**
 * Runs the mail engine in its own process, started on first use and restarted after a crash.
 * Untrusted server data is parsed there, away from the database and the window, and a heavy
 * synchronisation cannot block the main process.
 */
export function createProcessEngine(script: string, logger: Logger): MailEngine {
  let current: { child: UtilityProcess; engine: EngineConnection } | null = null

  function engine(): EngineConnection {
    if (current) return current.engine
    const child = utilityProcess.fork(script, [], { serviceName: 'R3N Mail Engine', stdio: 'ignore' })
    const connection = connectEngine({
      send: (message) => child.postMessage(message),
      onMessage: (listener) => void child.on('message', listener)
    })
    const started = { child, engine: connection }
    child.on('exit', (code) => {
      if (current === started) {
        current = null
        logger.error(`Mail engine stopped (exit code ${code})`)
      }
      connection.disconnected()
    })
    current = started
    return connection
  }

  return {
    testConnection: (config) => engine().testConnection(config),
    listFolders: (config) => engine().listFolders(config),
    syncFolder: (config, path, sink, signal) => engine().syncFolder(config, path, sink, signal),
    moveMessages: (config, request, sink, signal) => engine().moveMessages(config, request, sink, signal),
    close() {
      const stopping = current
      current = null
      stopping?.child.kill()
    }
  }
}
