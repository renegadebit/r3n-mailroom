/**
 * Runs a MailEngine on the far side of a message port. `serveEngine` wraps the real engine
 * (in the utility process); `connectEngine` returns a MailEngine that forwards to it.
 * The port is an interface so tests can join the two ends without a process.
 */
import type { ConnectionTestResult } from '@shared/domain'
import { cancelled, EngineError, type EngineErrorKind } from './errors'
import type { ConnectionConfig, MailEngine, MoveRequest, MoveSink, RemoteFolder, SyncSink } from './types'

export interface Port {
  send(message: unknown): void
  onMessage(listener: (message: unknown) => void): void
}

type Method = 'testConnection' | 'listFolders' | 'syncFolder' | 'moveMessages'
type Sink = SyncSink & MoveSink
type SinkMethod = keyof Sink

type ToEngine =
  | { type: 'call'; id: number; method: Method; config: ConnectionConfig; path?: string; move?: MoveRequest }
  | { type: 'cancel'; id: number }
  /** Answer to a `sink` message. */
  | { type: 'sinkResult'; id: number; ok: boolean; value?: unknown }

type FromEngine =
  | { type: 'result'; id: number; value: unknown }
  | { type: 'error'; id: number; kind: EngineErrorKind; message: string }
  /** One outstanding at a time per call: the engine waits for the answer. */
  | { type: 'sink'; id: number; method: SinkMethod; args: unknown[] }

export function serveEngine(engine: MailEngine, port: Port): void {
  interface Running {
    abort: AbortController
    answer?: { resolve: (value: unknown) => void; reject: (err: Error) => void; uninterruptible?: boolean }
  }
  const running = new Map<number, Running>()
  const send = (message: FromEngine) => port.send(message)

  function sinkFor(id: number, state: Running): SyncSink {
    const forward = (method: SinkMethod, ...args: unknown[]) =>
      new Promise<unknown>((resolve, reject) => {
        if (state.abort.signal.aborted) return reject(cancelled())
        state.answer = { resolve, reject }
        send({ type: 'sink', id, method, args })
      })
    return {
      opened: (folder) => forward('opened', folder) as Promise<number>,
      flags: (batch) => forward('flags', batch) as Promise<number[]>,
      flagsComplete: async (missing) => void (await forward('flagsComplete', missing)),
      messages: async (batch, skipped) => void (await forward('messages', batch, skipped))
    }
  }

  /** What has moved must be recorded even after a request to stop, so this ignores the signal. */
  const moveSinkFor = (id: number, state: Running): MoveSink => ({
    moved: (batch) =>
      new Promise((resolve, reject) => {
        state.answer = { resolve: () => resolve(), reject, uninterruptible: true }
        send({ type: 'sink', id, method: 'moved', args: [batch] })
      })
  })

  async function handle(call: Extract<ToEngine, { type: 'call' }>) {
    const state: Running = { abort: new AbortController() }
    running.set(call.id, state)
    try {
      let value: unknown
      if (call.method === 'syncFolder') await engine.syncFolder(call.config, call.path ?? '', sinkFor(call.id, state), state.abort.signal)
      else if (call.method === 'moveMessages') await engine.moveMessages(call.config, call.move!, moveSinkFor(call.id, state), state.abort.signal)
      else value = await engine[call.method](call.config)
      send({ type: 'result', id: call.id, value })
    } catch (err) {
      const e = err instanceof EngineError ? err : new EngineError('unknown', 'The mail engine failed unexpectedly.')
      send({ type: 'error', id: call.id, kind: e.kind, message: e.message })
    } finally {
      running.delete(call.id)
    }
  }

  port.onMessage((raw) => {
    const message = raw as ToEngine
    if (message.type === 'call') return void handle(message)
    const state = running.get(message.id)
    if (!state) return
    const answer = state.answer
    if (message.type === 'cancel') {
      state.abort.abort()
      if (answer?.uninterruptible) return
      state.answer = undefined
      answer?.reject(cancelled())
      return
    }
    state.answer = undefined
    if (message.ok) answer?.resolve(message.value)
    else answer?.reject(new EngineError('sink', 'The messages could not be stored.'))
  })
}

export interface EngineConnection extends MailEngine {
  /** The other side has gone: fail everything outstanding. */
  disconnected(): void
}

export function connectEngine(port: Port): EngineConnection {
  interface Pending {
    resolve: (value: unknown) => void
    reject: (err: Error) => void
    sink?: Partial<Sink>
  }
  const pending = new Map<number, Pending>()
  let nextId = 1
  const send = (message: ToEngine) => port.send(message)

  function call<T>(method: Method, config: ConnectionConfig, extra: { path?: string; move?: MoveRequest; sink?: Partial<Sink>; signal?: AbortSignal } = {}): Promise<T> {
    if (extra.signal?.aborted) return Promise.reject(cancelled())
    const id = nextId++
    const onAbort = () => send({ type: 'cancel', id })
    extra.signal?.addEventListener('abort', onAbort, { once: true })
    return new Promise<unknown>((resolve, reject) => {
      pending.set(id, { resolve, reject, sink: extra.sink })
      send({ type: 'call', id, method, config, path: extra.path, move: extra.move })
    }).finally(() => {
      pending.delete(id)
      extra.signal?.removeEventListener('abort', onAbort)
    }) as Promise<T>
  }

  async function runSink(id: number, sink: Partial<Sink> | undefined, method: SinkMethod, args: unknown[]) {
    try {
      if (!sink?.[method]) throw new Error('No sink')
      const value = await (sink[method] as (...a: unknown[]) => Promise<unknown>)(...args)
      send({ type: 'sinkResult', id, ok: true, value })
    } catch {
      // The sink's owner keeps the cause; the engine only needs to stop.
      send({ type: 'sinkResult', id, ok: false })
    }
  }

  port.onMessage((raw) => {
    const message = raw as FromEngine
    const entry = pending.get(message.id)
    if (!entry) return
    if (message.type === 'result') entry.resolve(message.value)
    else if (message.type === 'error') entry.reject(new EngineError(message.kind, message.message))
    else void runSink(message.id, entry.sink, message.method, message.args)
  })

  const disconnected = () => {
    for (const p of pending.values()) p.reject(new EngineError('closed', 'The mail engine stopped unexpectedly. Please try again.'))
  }
  return {
    testConnection: (config) => call<ConnectionTestResult>('testConnection', config),
    listFolders: (config) => call<RemoteFolder[]>('listFolders', config),
    syncFolder: (config, path, sink, signal) => call<void>('syncFolder', config, { path, sink, signal }),
    moveMessages: (config, move, sink, signal) => call<void>('moveMessages', config, { move, sink, signal }),
    close: disconnected,
    disconnected
  }
}
