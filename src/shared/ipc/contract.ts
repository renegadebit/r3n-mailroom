/**
 * Typed IPC contract: for every channel, the Zod schema its input must satisfy
 * and the TypeScript type of its output. The main process registers exactly one
 * handler per channel (enforced by types) and validates input at runtime.
 */
import { z } from 'zod'
import type { Account, AppInfo, AppSettings, CleanupAge, CleanupPage, CleanupPlan, CleanupRun, CleanupStatus, CleanupTotal, ConnectionTestResult, DashboardSummary, DecisionRecord, Folder, MessageRow, Page, RulePage, SenderRow, SoundAlert, StartupState, SyncStatus, WideRuleTrial } from '../domain'
import {
  accountIdSchema,
  accountSaveSchema,
  accountTestSchema,
  alertSaveSchema,
  alertTestSchema,
  cleanupAgeSchema,
  cleanupDecideSchema,
  cleanupPlanSchema,
  cleanupQuerySchema,
  cleanupRestoreSchema,
  cleanupRunIdSchema,
  cleanupStartSchema,
  folderIdSchema,
  idInputSchema,
  messageQuerySchema,
  ruleAutomaticSchema,
  ruleFilterSchema,
  senderQuerySchema,
  settingsUpdateSchema,
  wideRuleAutomaticSchema,
  wideRuleSaveSchema,
  wideRuleSchema
} from '../schemas'
import type { IpcChannel } from './channels'

interface ChannelDef<I extends z.ZodType, O> {
  input: I
  /** Phantom: carries the output type only. */
  output?: O
}
const def =
  <O>() =>
  <I extends z.ZodType>(input: I): ChannelDef<I, O> => ({ input })
const none = z.undefined()

export const ipcContract = {
  'app:getInfo': def<AppInfo>()(none),
  'app:openDataFolder': def<void>()(none),
  'app:openLogFolder': def<void>()(none),
  /** The renderer reports unexpected errors here so they reach the log file. */
  'app:logError': def<void>()(
    z.object({ source: z.string().max(100), message: z.string().max(2000), stack: z.string().max(8000).nullable() }).strict()
  ),
  'app:getStartup': def<StartupState>()(none),
  'app:setStartup': def<StartupState>()(z.object({ enabled: z.boolean() }).strict()),
  'settings:get': def<AppSettings>()(none),
  'settings:update': def<AppSettings>()(settingsUpdateSchema),
  'dashboard:summary': def<DashboardSummary>()(none),
  'accounts:list': def<Account[]>()(none),
  'accounts:save': def<Account>()(accountSaveSchema),
  'accounts:test': def<ConnectionTestResult>()(accountTestSchema),
  /** Removes the account, its password and its local messages. Nothing changes on the server. */
  'accounts:delete': def<void>()(idInputSchema),
  'folders:list': def<Folder[]>()(accountIdSchema),
  /** Ask the server for its folders and counts. */
  'folders:refresh': def<Folder[]>()(accountIdSchema),
  'sync:start': def<SyncStatus>()(folderIdSchema),
  'sync:cancel': def<void>()(folderIdSchema),
  'sync:status': def<SyncStatus[]>()(none),
  'messages:list': def<Page<MessageRow>>()(messageQuerySchema),
  'senders:list': def<Page<SenderRow>>()(senderQuerySchema),
  'cleanup:list': def<CleanupPage>()(cleanupQuerySchema),
  'cleanup:totals': def<CleanupTotal[]>()(none),
  'cleanup:age': def<CleanupAge>()(cleanupAgeSchema),
  /** Records decisions locally; no email is touched. Returns the earlier ones, for undo. */
  'cleanup:decide': def<DecisionRecord[]>()(cleanupDecideSchema),
  'cleanup:restore': def<void>()(cleanupRestoreSchema),
  'cleanup:plan': def<CleanupPlan>()(cleanupPlanSchema),
  /** Moves email on the mail server, as previewed by `cleanup:plan`. */
  'cleanup:start': def<CleanupStatus>()(cleanupStartSchema),
  'cleanup:stop': def<void>()(none),
  'cleanup:status': def<CleanupStatus | null>()(none),
  'cleanup:runs': def<CleanupRun[]>()(none),
  /** Moves the email of an earlier run back to where it was. */
  'cleanup:putBack': def<CleanupStatus>()(cleanupRunIdSchema),
  'rules:list': def<RulePage>()(ruleFilterSchema),
  /** Automatic rules move email after each synchronisation. Returns how many changed. */
  'rules:setAutomatic': def<number>()(ruleAutomaticSchema),
  /** What a rule about any sender would move now. */
  'rules:tryWide': def<WideRuleTrial>()(wideRuleSchema),
  /** A new rule, or one whose meaning changes, is not automatic. */
  'rules:saveWide': def<void>()(wideRuleSaveSchema),
  'rules:deleteWide': def<void>()(idInputSchema),
  'rules:setWideAutomatic': def<void>()(wideRuleAutomaticSchema),
  'alerts:list': def<SoundAlert[]>()(none),
  'alerts:save': def<void>()(alertSaveSchema),
  'alerts:delete': def<void>()(idInputSchema),
  'alerts:test': def<void>()(alertTestSchema)
} satisfies Record<IpcChannel, ChannelDef<z.ZodType, unknown>>

export type IpcContract = typeof ipcContract
/** What the renderer sends (before defaults/transforms). */
export type ChannelInput<C extends IpcChannel> = z.input<IpcContract[C]['input']>
/** What the handler receives (after validation, defaults and transforms). */
export type ChannelParsedInput<C extends IpcChannel> = z.output<IpcContract[C]['input']>
export type ChannelOutput<C extends IpcChannel> = IpcContract[C] extends ChannelDef<z.ZodType, infer O> ? O : never
