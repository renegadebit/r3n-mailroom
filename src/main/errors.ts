import type { IpcErrorPayload } from '@shared/ipc/channels'

/** An error that is safe to show to the user and crosses IPC with its code intact. */
export class AppError extends Error {
  constructor(
    readonly code: IpcErrorPayload['code'],
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export const notFound = (what: string, id: number | string) => new AppError('NOT_FOUND', `${what} ${id} was not found`)

/** Translate SQLite constraint errors into user-facing AppErrors. */
export function translateDbError(err: unknown): unknown {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    const message = 'message' in err ? String(err.message) : ''
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const column = /UNIQUE constraint failed: \w+\.(\w+)/.exec(message)?.[1]
      return new AppError('CONFLICT', column ? `That ${column.replace(/_/g, ' ')} is already in use` : 'That record already exists')
    }
    if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      return new AppError('CONFLICT', 'This record is referenced by other data, or refers to a record that does not exist')
    }
  }
  return err
}
