import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export type LogLevel = 'INFO' | 'WARN' | 'ERROR'

export interface Logger {
  readonly file: string
  info(message: string): void
  warn(message: string, err?: unknown): void
  error(message: string, err?: unknown): void
}

const MAX_BYTES = 1024 * 1024
const KEEP = 3

/** Message and stack only. Never the arguments of a call: those may contain passwords or mail. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

/**
 * A small rotating log file: r3n-mailroom.log, rolled to .1, .2 … when it passes 1 MB.
 * Writes are synchronous so the last lines before a crash are not lost. Logging must
 * never break the app, so write failures are swallowed.
 */
export function createLogger(dir: string, options: { echo?: boolean } = {}): Logger {
  const file = join(dir, 'r3n-mailroom.log')
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // ignore: logging is best-effort
  }

  function rotate() {
    try {
      if (!existsSync(file) || statSync(file).size < MAX_BYTES) return
      rmSync(join(dir, `r3n-mailroom.${KEEP}.log`), { force: true })
      for (let i = KEEP - 1; i >= 1; i--) {
        const from = join(dir, `r3n-mailroom.${i}.log`)
        if (existsSync(from)) renameSync(from, join(dir, `r3n-mailroom.${i + 1}.log`))
      }
      renameSync(file, join(dir, 'r3n-mailroom.1.log'))
    } catch {
      // ignore
    }
  }

  function write(level: LogLevel, message: string, err?: unknown) {
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${message}${err === undefined ? '' : `\n    ${describeError(err).replace(/\n/g, '\n    ')}`}\n`
    if (options.echo) (level === 'ERROR' ? console.error : console.log)(line.trimEnd())
    try {
      rotate()
      appendFileSync(file, line, 'utf8')
    } catch {
      // ignore
    }
  }

  return {
    file,
    info: (m) => write('INFO', m),
    warn: (m, e) => write('WARN', m, e),
    error: (m, e) => write('ERROR', m, e)
  }
}
