import type { IMAPServer } from 'imapkit'

export interface TestMessage {
  raw: string
  flags?: string[]
  internaldate?: Date
}
export function rawMessage(message?: {
  from?: string
  to?: string
  subject?: string
  date?: string
  id?: string
  body?: string
  attachment?: string
  unsubscribe?: string
}): string
export function generateMessages(count: number): TestMessage[]
export function startImapServer(options?: { messages?: TestMessage[]; secure?: boolean; plugins?: string[] }): Promise<{
  port: number
  username: string
  password: string
  ca: string
  control: IMAPServer['control']
  script: IMAPServer['script']
  commands(): string[]
  stop(): Promise<void>
}>
