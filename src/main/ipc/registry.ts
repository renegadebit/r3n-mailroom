import { z } from 'zod'
import { IPC_CHANNELS, type IpcChannel, type IpcResult } from '@shared/ipc/channels'
import { ipcContract, type ChannelOutput, type ChannelParsedInput } from '@shared/ipc/contract'
import { AppError } from '../errors'

export type HandlerMap = {
  [C in IpcChannel]: (input: ChannelParsedInput<C>) => ChannelOutput<C> | Promise<ChannelOutput<C>>
}

export interface IpcLogger {
  error(message: string, err: unknown): void
}

/**
 * Validate input against the channel's schema, run the handler and wrap the outcome
 * in an IpcResult. Never throws: unexpected errors are logged and reported generically
 * so internal details (paths, SQL) are not leaked to the renderer.
 */
export async function dispatch<C extends IpcChannel>(
  handlers: HandlerMap,
  channel: C,
  rawInput: unknown,
  logger: IpcLogger = console
): Promise<IpcResult<ChannelOutput<C>>> {
  if (!(IPC_CHANNELS as readonly string[]).includes(channel)) {
    return { ok: false, error: { code: 'FORBIDDEN', message: `Unknown channel ${String(channel)}` } }
  }
  const parsed = ipcContract[channel].input.safeParse(rawInput)
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: 'VALIDATION', message: z.prettifyError(parsed.error), details: parsed.error.issues }
    }
  }
  try {
    const handler = handlers[channel] as (input: unknown) => ChannelOutput<C> | Promise<ChannelOutput<C>>
    const data = await handler(parsed.data)
    return { ok: true, data }
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message, details: err.details } }
    logger.error(`IPC handler ${channel} failed`, err)
    return { ok: false, error: { code: 'INTERNAL', message: 'An unexpected error occurred. See the application log for details.' } }
  }
}
