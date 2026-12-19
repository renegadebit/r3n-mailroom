import type { IpcChannel, IpcErrorPayload } from '@shared/ipc/channels'
import type { ChannelInput, ChannelOutput } from '@shared/ipc/contract'

export class IpcCallError extends Error {
  constructor(
    readonly channel: IpcChannel,
    readonly code: IpcErrorPayload['code'],
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = 'IpcCallError'
  }
}

type Args<C extends IpcChannel> = [ChannelInput<C>] extends [undefined] ? [] : [input: ChannelInput<C>]

/**
 * Typed IPC call. Resolves with the handler's output or rejects with IpcCallError.
 * Inputs are plain-cloned to strip Vue reactive proxies before structured cloning.
 */
export async function call<C extends IpcChannel>(channel: C, ...args: Args<C>): Promise<ChannelOutput<C>> {
  const input = args.length ? JSON.parse(JSON.stringify(args[0])) : undefined
  const result = await window.r3n.invoke(channel, input)
  if (result.ok) return result.data as ChannelOutput<C>
  throw new IpcCallError(channel, result.error.code, result.error.message, result.error.details)
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
