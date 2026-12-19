import type { BridgeApi } from '../shared/ipc/channels'

declare global {
  interface Window {
    r3n: BridgeApi
  }
}

export {}
