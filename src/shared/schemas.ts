import { z } from 'zod'
import { CLEANUP_DECISIONS, CONNECTION_SECURITY, PAGE_SIZES } from './domain'

const id = z.number().int().positive()
// eslint-disable-next-line no-control-regex
const noControls = (s: string) => !/[\u0000-\u001f\u007f]/.test(s)
const line = (max: number) => z.string().trim().min(1).max(max).refine(noControls, 'Must not contain control characters')

export const idInputSchema = z.object({ id }).strict()
export const accountIdSchema = z.object({ accountId: id }).strict()
export const folderIdSchema = z.object({ folderId: id }).strict()

export const settingsUpdateSchema = z
  .object({
    theme: z.enum(['light', 'dark', 'system']),
    sidebarCollapsed: z.boolean(),
    messagesPerPage: z.union(PAGE_SIZES.map((n) => z.literal(n)))
  })
  .partial()
  .strict()

/** A bare hostname or IP address: no scheme, port, path or credentials. */
const hostSchema = line(253)
  .transform((h) => h.toLowerCase())
  .refine((h) => /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/.test(h) || /^[0-9a-f:]+$/.test(h), 'Enter a server name such as imap.example.com')

const connectionFields = {
  host: hostSchema,
  port: z.number().int().min(1).max(65535),
  security: z.enum(CONNECTION_SECURITY),
  username: line(320),
  /** Omit to use the stored password of an existing account. Never trimmed. */
  password: z.string().min(1).max(1024).refine(noControls, 'Must not contain control characters').optional()
}

export const accountSaveSchema = z
  .object({ id: id.optional(), name: line(120), email: line(320).pipe(z.email('Enter a valid email address')), ...connectionFields })
  .strict()

export const accountTestSchema = z.object({ id: id.optional(), ...connectionFields }).strict()

const paging = {
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
  direction: z.enum(['asc', 'desc']).default('desc'),
  search: z.string().trim().max(200).default(''),
  accountId: id.nullable().default(null),
  folderId: id.nullable().default(null)
}

const senderKey = z.string().max(320)
const cleanupList = {
  /** Which list: senders still to review, or those with one decision. */
  show: z.enum(['undecided', ...CLEANUP_DECISIONS]).default('undecided'),
  groupBy: z.enum(['sender', 'domain']).default('sender')
}
const cleanupFilterSchema = z
  .object({ ...cleanupList, preset: z.enum(['all', 'few', 'unread']).default('all'), search: z.string().trim().max(200).default('') })
  .strict()

export const cleanupQuerySchema = cleanupFilterSchema
  .extend({ sort: z.enum(['count', 'size', 'recent']).default('count'), limit: z.number().int().min(1).max(500).default(200) })
  .strict()

export const cleanupDecideSchema = z
  .object({
    filter: cleanupFilterSchema,
    /** One group, or null for every group the filter matches. */
    key: senderKey.nullable(),
    decision: z.enum(CLEANUP_DECISIONS).nullable()
  })
  .strict()

export const cleanupRestoreSchema = z
  .array(z.object({ senderKey, decision: z.enum(CLEANUP_DECISIONS).nullable() }).strict())
  .max(200_000)

export const MESSAGE_SORTS = ['sender', 'subject', 'received', 'account', 'folder', 'size'] as const
export type MessageSort = (typeof MESSAGE_SORTS)[number]

export const messageQuerySchema = z
  .object({
    ...paging,
    sort: z.enum(MESSAGE_SORTS).default('received'),
    /** Exact sender group; '' selects messages with no sender address. */
    senderKey: senderKey.nullable().default(null),
    /** The messages behind one group of the Cleanup Queue. */
    cleanup: z.object({ ...cleanupList, key: senderKey }).strict().nullable().default(null),
    unreadOnly: z.boolean().default(false)
  })
  .strict()

export const SENDER_SORTS = ['sender', 'count', 'unread', 'size', 'first', 'last'] as const
export type SenderSort = (typeof SENDER_SORTS)[number]

export const senderQuerySchema = z.object({ ...paging, sort: z.enum(SENDER_SORTS).default('count') }).strict()

export type CleanupFilter = z.output<typeof cleanupFilterSchema>
export type CleanupQuery = z.output<typeof cleanupQuerySchema>
export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>
export type AccountSaveInput = z.output<typeof accountSaveSchema>
export type AccountTestInput = z.output<typeof accountTestSchema>
export type MessageQuery = z.output<typeof messageQuerySchema>
export type SenderQuery = z.output<typeof senderQuerySchema>
