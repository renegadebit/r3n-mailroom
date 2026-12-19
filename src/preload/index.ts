import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { BRIDGE_KEY, IPC_CHANNELS, IPC_EVENTS, type BridgeApi, type IpcChannel, type IpcResult } from '@shared/ipc/channels'

const allowed = new Set<string>(IPC_CHANNELS)
const events = new Set<string>(IPC_EVENTS)

/**
 * The only surface the renderer can reach: invoke() and on(), each restricted to an
 * allowlist. Input validation happens in the main process.
 */
const api: BridgeApi = {
  invoke(channel: IpcChannel, input?: unknown): Promise<IpcResult<unknown>> {
    if (!allowed.has(channel)) {
      return Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: `Unknown channel ${String(channel)}` } })
    }
    return ipcRenderer.invoke(channel, input) as Promise<IpcResult<unknown>>
  },
  on(event, listener) {
    if (!events.has(event)) throw new Error(`Unknown event ${String(event)}`)
    // The IpcRendererEvent is not passed on: it would expose ipcRenderer to the page.
    const forward = (_event: IpcRendererEvent, payload: unknown) => listener(payload as never)
    ipcRenderer.on(event, forward)
    return () => void ipcRenderer.removeListener(event, forward)
  }
}

contextBridge.exposeInMainWorld(BRIDGE_KEY, api)
