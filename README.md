# R3N Mailroom

A local-first desktop app for getting a mailbox under control. Mailroom treats email as a set of records to organise, not a stream to scroll: it copies message details from your IMAP account to your computer, then lets you search, sort and group them by sender.

There is no cloud service, subscription or tracking. It is a sibling of [R3N Ledger](https://github.com/renegadebit/r3n-ledger) and shares its look and conventions.

## Current scope

**Working now**

- Add, edit, test and remove any number of IMAP accounts, over TLS or required STARTTLS.
- List an account's folders with message and unread counts.
- Synchronise message details from the folders you choose, with progress and cancel. New mail is then checked for at start and every 15 minutes, which you can change or turn off.
- Keep running in the notification area when the window is closed.
- Start with Windows, in the notification area (installed app only, off by default).
- **Inbox**: search, sort, filter and page through synchronised messages.
- **Cleanup Queue**: go through senders and mark each one keep, keep for a number of days, protect, archive or bin, one at a time from the keyboard or many at once. Group by address or company domain, show only mailing lists, and undo anything. Then preview what the decisions would move, try it on ten messages, and carry it out. Moved email can be put back.
- **Rules**: the decisions that move email, as a list, and rules about any sender, such as binning mailing list email older than 90 days. Those can look at mailing lists, read email, age and size. Any rule can be made automatic so it is carried out after each synchronisation. None are automatic unless you turn them on.
- **Senders**: messages grouped by address, with counts, unread, total size and dates. Select a sender to see their messages.

**Not built yet**: unsubscribing, reading message bodies and sending email.

**Mailroom never deletes email.** Everything is read-only except carrying out decisions and rules, which moves messages to the account's own bin or archive folder after you confirm or when you have made a rule automatic.

Windows is the current target. Nothing is deliberately Windows-only, but other systems are untested.

## Set up for development

You need Node.js 22.12 or newer.

```sh
npm install
npm run dev
```

Electron downloads its own binary the first time it runs.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the app with hot reload |
| `npm test` | Run the tests, including synchronisation against a local IMAP server |
| `npm run typecheck` | Check main, preload, shared and renderer types |
| `npm run build` | Typecheck and compile into `out/` |
| `npm run smoke` | Build, then drive the real app end to end against a local IMAP server |
| `npm run dist` | Build a Windows installer in `release/` (unsigned) |
| `npm run smoke:packaged` | Run the same check on the packaged app |
| `npx electron scripts/make-icons.cjs` | Regenerate icons from `resources/r3n-mailroom-icon.svg` |

Closing the window leaves the app running, also under `npm run dev`. Quit from its icon in the notification area, or turn that off in Settings. The installed app and `npm run dev` share the same data and only one can run at a time, so quit one before starting the other.

Set `R3N_DB_PATH` to an absolute path to use a separate development database.

## Connect an account

In **Accounts**, choose **Add account**, enter the details from your provider, and use **Test connection** before saving. Then choose **Synchronise** beside a folder.

For **Zoho Mail**:

1. Turn on IMAP access in Zoho Mail's settings, under Mail Accounts.
2. Use port `993` with TLS. The server is usually `imap.zoho.com` for personal accounts and `imappro.zoho.com` for addresses on your own domain. Accounts in other regions use another ending, such as `.eu` or `.in`. Zoho shows the right one on the same settings page.
3. Use your full email address as the username. If you have two-factor authentication on, create an application-specific password and use that.

## Architecture

```
Renderer (Vue 3, Pinia)          Main process                          Mail engine (utility process)
sandboxed, no Node      ──IPC──▶ Zod-validated handlers      ──port──▶ ImapFlow: LIST, STATUS,
                        ◀─────── services → repositories     ◀──────── EXAMINE, FETCH, MOVE
                                 → SQLite
```

| Location | Responsibility |
| --- | --- |
| `src/shared/` | Domain types, Zod schemas and the typed IPC contract |
| `src/preload/` | The bridge: `invoke()` and `on()`, each limited to an allowlist |
| `src/main/ipc/` | Validation, dispatch and error envelopes |
| `src/main/services/` | Accounts, credentials, synchronisation and cleanup |
| `src/main/repositories/` | SQL only |
| `src/main/db/` | Connection and append-only migrations |
| `src/main/engine/` | The mail engine and its message protocol |
| `src/renderer/src/` | Interface |

To add an IPC channel, name it in `channels.ts`, describe it in `contract.ts` and implement it in `handlers.ts`. The compiler reports a missing step.

### The mail engine is replaceable

`src/main/engine/types.ts` defines `MailEngine`: four methods that exchange plain data. The engine knows nothing about the database or the interface. In the app it runs in its own process, so parsing mail cannot freeze the window. A native implementation could replace it without changes elsewhere.

### How synchronisation works

Folders synchronise one at a time. Each run:

1. Opens the folder with `EXAMINE`, which is read-only. If its UIDVALIDITY has changed, the old UIDs mean nothing, so the local copy of that folder is dropped.
2. Reads the UID and flags of every message. This updates read and flagged status, removes messages that are gone from the server, and finds which ones are missing locally.
3. Downloads details of the missing messages, newest first, in batches of 200. Each batch is stored before the next is requested. Messages stored by versions before 0.2.0 are downloaded once more, to find out whether they came from a mailing list.

An automatic run skips messages it has already seen, so it reads only new mail. Changes to older mail made elsewhere, such as reading or deleting it, appear with the next full run: when you choose **Synchronise**, or at least every 24 hours while automatic checks are on.

Messages are unique by folder, UIDVALIDITY and UID, so repeating a run cannot create duplicates. A run that is cancelled or loses its connection keeps what it stored, and the next run fetches the rest. Bodies and attachments are never downloaded; attachment counts come from the message structure. Apart from the standard details, only the `List-Unsubscribe` header is read.

### How carrying out decisions works

The preview is worked out from the messages stored on your computer. Moving them then follows these rules:

- The set of messages must be the one that was previewed. If email or decisions have changed, the run is refused and a new preview is shown.
- The server must support the `MOVE` extension. Copying and then deleting is never used as a substitute.
- The folder's UIDVALIDITY must match the stored one, or nothing is moved.
- Flags are read again before each batch of up to 200. Messages flagged by then stay where they are.
- Bin moves every stored message from the sender, "keep for a time" moves those older than the chosen days, and archive moves only those in the inbox. Keep and protect move nothing.
- Rules about any sender bin or archive email that meets all their conditions. They skip every sender with a decision of any kind, including keep and protect. If two rules match a message, binning comes before archiving, then the older rule.
- If a rule is about read email, messages that are unread on the server by then stay where they are.
- Only synchronised folders are covered. Own addresses, Sent, Drafts, Bin and Spam are left out.
- Automatic rules follow the same steps without a preview, once no synchronisation is left to run, in the accounts just synchronised. Putting their email back makes the rules that moved it manual again, or it would be moved again at once.
- Each batch is recorded, so a run can be stopped and later put back. This needs a server with `UIDPLUS`, and only works while the messages are still in the bin. Gmail's other labels are not restored.

If the connection drops during a batch, synchronise the folder: that brings the local copy back in line with the server.

### Things to know about the data

- Senders are grouped by lower-cased address. `name+tag@` and `name@` stay separate.
- Gmail shows one message in several folders, because its folders are labels. Totals that span folders count it once. On other servers, copies in different folders are separate messages and count separately.
- The Cleanup Queue leaves out your own addresses and the Sent, Drafts, Bin and Spam folders. A decision belongs to the sender, so it covers every account and any later email from them.
- A message counts as mailing list email if it has a `List-Unsubscribe` header. Newsletters and offers do, but so do some notifications, such as those from forums or shops. A sender is shown as a mailing list when more than half of their messages have it; a company, when that is true of all its addresses.
- Grouping by company uses the registered domain, from the public suffix list. Addresses at public providers such as Gmail are never grouped.
- "Received" is the server's delivery date. The sender's own date appears when you hover over it.
- Changing an account's server or username clears its local messages, because it may be a different mailbox.

### Libraries

SQLite is accessed through better-sqlite3, whose build includes FTS5 for future full-text search; for now, search uses `LIKE`. The interface font is Geist (SIL Open Font License), bundled with the app. tldts supplies the public suffix list for grouping senders by company. MailParser is not installed yet because nothing parses message bodies. The tests use [ImapKit](https://github.com/postalsys/imapkit), an in-memory IMAP server from ImapFlow's maintainers.

## Security

- The renderer is sandboxed with context isolation on and Node integration off. A strict content security policy blocks all remote content, and the window cannot navigate or open links.
- Every IPC input is validated, and only the app's own window may call it.
- Passwords are encrypted with Electron's `safeStorage` (DPAPI on Windows) and kept in their own table. They are never sent to the renderer or written to logs. If the system has no secure storage, Mailroom refuses to save a password.
- A saved password is only sent to the server and username it was saved for.
- Encryption is always required and certificates are always checked. There is no option to turn this off, so servers with self-signed certificates are not supported.
- Names and subjects are treated as untrusted: control characters and text-direction tricks are removed, and they are only ever shown as text.

Message details such as senders and subjects are **not** encrypted in the database. Anyone who can read your user folder can read them.

## Local data

On Windows everything is in `%APPDATA%\R3N Mailroom`: the database `r3n-mailroom.sqlite`, `logs/` and the window position. Uninstalling keeps this folder. The only thing stored elsewhere is the entry for starting with Windows, which uninstalling removes. Logs record errors, not email.

## Licence

[GPL-3.0-or-later](LICENSE)
