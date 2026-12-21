/** Domain types shared by the main process, the renderer and the tests. Timestamps are ISO-8601 UTC. */

export type ThemePreference = 'light' | 'dark' | 'system'

/** `tls`: encrypted from the first byte (usually 993). `starttls`: must upgrade before login (usually 143). */
export const CONNECTION_SECURITY = ['tls', 'starttls'] as const
export type ConnectionSecurity = (typeof CONNECTION_SECURITY)[number]

export const PAGE_SIZES = [100, 200, 500] as const
export type PageSize = (typeof PAGE_SIZES)[number]

export interface AppSettings {
  theme: ThemePreference
  sidebarCollapsed: boolean
  messagesPerPage: PageSize
  /** Check for new email this often, and when the app starts. 0 for never. */
  autoSyncMinutes: AutoSyncMinutes
  /** Closing the window leaves the app running in the notification area. */
  keepInTray: boolean
  /** The user has been told about the above. */
  trayExplained: boolean
}

export const AUTO_SYNC_MINUTES = [0, 5, 15, 30, 60] as const
export type AutoSyncMinutes = (typeof AUTO_SYNC_MINUTES)[number]

/** Whether Windows starts the app at sign-in. Not available in a copy run from the project. */
export interface StartupState {
  available: boolean
  enabled: boolean
}

export interface AppInfo {
  appName: string
  version: string
  electronVersion: string
  platform: string
  databasePath: string
  schemaVersion: number
  latestSchemaVersion: number
}

/** Never carries the password: only whether one is stored. */
export interface Account {
  id: number
  name: string
  email: string
  host: string
  port: number
  security: ConnectionSecurity
  username: string
  hasPassword: boolean
  createdAt: string
  updatedAt: string
}

export interface ConnectionTestResult {
  folderCount: number
  durationMs: number
}

export interface Folder {
  id: number
  accountId: number
  path: string
  name: string
  /** Nesting level, for indentation. */
  depth: number
  /** IMAP special use such as `\Inbox`, `\Sent` or `\Trash`. */
  specialUse: string | null
  /** False for containers that cannot hold messages. */
  selectable: boolean
  /** False when the server no longer lists a folder that still has local messages. */
  onServer: boolean
  /** Counts on the server when last checked; null if never reported. */
  messageCount: number | null
  unreadCount: number | null
  /** Messages stored locally. */
  localCount: number
  lastSyncedAt: string | null
}

export interface Recipient {
  kind: 'to' | 'cc' | 'bcc'
  name: string
  address: string
}

export interface MessageRow {
  id: number
  accountId: number
  accountName: string
  folderId: number
  folderPath: string
  senderKey: string
  senderName: string
  senderAddress: string
  recipients: Recipient[]
  subject: string
  /** When the server received it. */
  receivedAt: string
  /** The Date header, which the sender controls. */
  sentAt: string | null
  size: number
  isRead: boolean
  isFlagged: boolean
  /** Null when the server did not report the message structure. */
  attachmentCount: number | null
}

export interface Page<T> {
  rows: T[]
  total: number
}

export interface SenderRow {
  /** Normalised address that groups the messages; '' when messages had no sender address. */
  senderKey: string
  name: string
  messageCount: number
  unreadCount: number
  totalSize: number
  firstReceivedAt: string
  lastReceivedAt: string
}

export const SYNC_ACTIVE_STATES = ['queued', 'running'] as const
export type SyncState = (typeof SYNC_ACTIVE_STATES)[number] | 'done' | 'error' | 'cancelled'

export interface SyncStatus {
  folderId: number
  accountId: number
  accountName: string
  folderPath: string
  /** Started by the app, not the user. Usually reads only new mail. */
  automatic: boolean
  state: SyncState
  phase: 'connecting' | 'checking' | 'downloading'
  /** Progress within the current phase. */
  processed: number
  total: number
  added: number
  updated: number
  removed: number
  /** Messages the server could not describe; tried again next time. */
  skipped: number
  error: string | null
}

export const CLEANUP_DECISIONS = ['keep', 'expire', 'protect', 'archive', 'trash'] as const
export type CleanupDecision = (typeof CLEANUP_DECISIONS)[number]

/** A sender, or all senders of one organisation, in the Cleanup Queue. */
export interface CleanupGroup {
  /** Sender address or domain, depending on the grouping. */
  key: string
  name: string
  senderCount: number
  messageCount: number
  unreadCount: number
  flaggedCount: number
  /** Mostly mailing list email, from every address in the group. */
  isList: boolean
  totalSize: number
  firstReceivedAt: string
  lastReceivedAt: string
  /** For `expire`: days to keep email, or null when the group's senders differ. */
  keepDays: number | null
}

/** How much of a group's email is older than a number of days. */
export interface CleanupAge {
  messageCount: number
  totalSize: number
}

export interface CleanupPage extends Page<CleanupGroup> {
  /** Everything the filter matches, including groups beyond this page. */
  matching: { senderCount: number; messageCount: number; flaggedCount: number; totalSize: number }
  /** Messages not yet checked for being from a mailing list. */
  unlabelledCount: number
}

export interface CleanupTotal {
  /** Null for senders still to be reviewed. */
  decision: CleanupDecision | null
  senderCount: number
  messageCount: number
  totalSize: number
}

/** Decisions that move email on the server. The others leave it where it is. */
export const CLEANUP_ACTIONS = ['trash', 'expire', 'archive'] as const
export type CleanupAction = (typeof CLEANUP_ACTIONS)[number]

/** What can be carried out separately: each kind of decision, and the rules about any sender. */
export const CLEANUP_PARTS = [...CLEANUP_ACTIONS, 'rule'] as const
export type CleanupPart = (typeof CLEANUP_PARTS)[number]

/** What carrying out the decisions and rules would move. */
export interface CleanupPlan {
  /** When ages were worked out. Handed back with `token` to run exactly this plan. */
  asOf: string
  token: string
  /** Of the chosen actions; `actions` covers all of them. */
  messageCount: number
  totalSize: number
  actions: {
    action: CleanupPart
    senderCount: number
    messageCount: number
    totalSize: number
    /** Left alone because they are flagged. */
    flaggedCount: number
    /** Impossible to move: the account has no known bin or archive folder. */
    blockedCount: number
  }[]
  /** The rules that `ruleId` refers to. */
  rules: WideRule[]
  /** Largest first, limited in number. */
  senders: { senderKey: string; name: string; action: CleanupPart; ruleId: number | null; keepDays: number | null; messageCount: number; totalSize: number }[]
  /** The messages that would move first, which are the ones a test run moves. */
  sample: { id: number; senderKey: string; senderName: string; subject: string; receivedAt: string; action: CleanupPart; toPath: string }[]
}

/** Email moved earlier. */
export interface CleanupRun {
  id: number
  startedAt: string
  automatic: boolean
  messageCount: number
  totalSize: number
  restoredCount: number
  restorableCount: number
}

export interface CleanupStatus {
  kind: 'apply' | 'restore'
  /** Started by rules after a synchronisation, not by the user. */
  automatic: boolean
  state: 'running' | 'done' | 'stopped' | 'error'
  processed: number
  total: number
  moved: number
  /** Flagged on the server since the last synchronisation, so left alone. */
  flagged: number
  /** Needed to be read, but unread on the server, so left alone. */
  unread: number
  /** No longer in the folder. */
  missing: number
  error: string | null
}

export interface DecisionRecord {
  senderKey: string
  decision: CleanupDecision | null
  /** Set only for `expire`. */
  keepDays: number | null
  /** Carried out after each synchronisation. */
  automatic: boolean
}

/** A decision that moves email, as a standing instruction for one sender. */
export interface Rule {
  senderKey: string
  name: string
  action: CleanupAction
  keepDays: number | null
  automatic: boolean
  /** Messages it would move now. */
  dueCount: number
}

export const WIDE_ACTIONS = ['trash', 'archive'] as const

/** Which email a rule about any sender covers. All conditions must hold, and there is at least one. */
export interface WideRuleFields {
  action: (typeof WIDE_ACTIONS)[number]
  listsOnly: boolean
  /** Only email that has been read. */
  readOnly: boolean
  olderThanDays: number | null
  largerThanMb: number | null
}

export interface WideRule extends WideRuleFields {
  id: number
  automatic: boolean
}

export interface WideRuleTrial {
  messageCount: number
  senderCount: number
  totalSize: number
}

/** `rows` are the rules about one sender. */
export interface RulePage extends Page<Rule> {
  automaticCount: number
  /** Messages the matching rules that are not automatic would move now. */
  manualDueCount: number
  /** Rules about any sender, whatever the filter. */
  wide: (WideRule & { dueCount: number })[]
  /** Messages not yet checked for being from a mailing list. */
  unlabelledCount: number
}

/** Sounds that come with Windows. */
export const ALERT_SOUNDS = ['mail', 'message', 'reminder', 'text', 'alarm'] as const
export type AlertSound = (typeof ALERT_SOUNDS)[number]

export interface SoundAlertFields {
  /** Text to find in the subject of new email, in any letter case. */
  contains: string
  sound: AlertSound
  enabled: boolean
}

export interface SoundAlert extends SoundAlertFields {
  id: number
}

export interface DashboardSummary {
  messageCount: number
  unreadCount: number
  senderCount: number
  totalSize: number
  accounts: {
    id: number
    name: string
    email: string
    messageCount: number
    unreadCount: number
    totalSize: number
    /** Folders with stored messages, even if the first synchronisation has not finished. */
    syncedFolders: number
    /** Last complete synchronisation of any folder. */
    lastSyncedAt: string | null
  }[]
}

export const isSyncActive = (s: Pick<SyncStatus, 'state'> | undefined): boolean => s?.state === 'queued' || s?.state === 'running'
