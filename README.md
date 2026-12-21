# R3N Mailroom

A fast, local-first email organiser and filter system for Windows. Mailroom takes a similar approach to [R3N Ledger](https://github.com/renegadebit/r3n-ledger), but applies it to email organisation: bring records together, see what is taking up space, and work through them with clear decisions and repeatable rules.

**Mailroom is not an email client.** Use your usual mail app to read and send email, and Mailroom to search, sort, group and clean up your mailbox.

## Download

[**Download the Windows installer (.exe)**](https://github.com/renegadebit/r3n-mailroom/releases/latest)

Windows x64 is the current target. The installer is unsigned, so Windows may show an unrecognised publisher warning. Other platforms are untested.

## What it does

- Connect multiple IMAP accounts and synchronise message details from the folders you choose.
- Search, sort and filter email by sender, subject, account, folder and more.
- Review senders in a keyboard-friendly **Cleanup Queue**, grouped by address or company domain. Focus on mailing lists, frequent senders, unread email or space used.
- Keep, protect, archive, bin, or keep a sender's email for a chosen number of days. Preview the results, try ten messages first, and undo decisions or put moved email back.
- Create rules based on mailing lists, read status, age and size. Turn on automatic cleanup per rule when you are ready.
- Check for new mail in the background, keep running in the notification area, and optionally start with Windows.
- Play a Windows notification sound when new email subjects match text you choose.
- Choose a light or dark theme.

Mailroom moves messages to your account's own archive or bin; it never permanently deletes them. Moving email changes your server mailbox, so those changes also appear in your normal email client. Automatic rules are off until you enable them. Only synchronised folders are covered, and protected senders, flagged messages and special folders have safeguards.

There is no cloud service, subscription or tracking. Message bodies and attachments are never downloaded. Account passwords use the operating system's secure storage; cached message details such as subjects and senders are stored locally without encryption.

Reading message bodies, sending email and unsubscribing are not currently supported.

## Screenshots

All screenshots show the real app with a disposable demo mailbox, fictional senders and synthetic email. No personal mailbox data is shown.

### Cleanup Queue

Review a sender's email together and decide what to keep, archive or bin.

![Cleanup Queue with fictional senders and demo email](docs/screenshots/cleanup.png)

### Inbox

Search, sort and filter synchronised message details across your accounts.

![Inbox showing synthetic email in the light theme](docs/screenshots/inbox.png)

### Rules and sounds

Review sender decisions, add cleanup rules and choose subject-based sound alerts.

![Rules and notification sounds using dummy data](docs/screenshots/rules.png)

### Overview

See mailbox totals, unread email and the senders taking up space.

![Mailbox overview using synthetic email in the dark theme](docs/screenshots/dashboard.png)

## Getting started

Install Mailroom, open **Accounts**, choose **Add account**, and enter your provider's IMAP settings. Use **Test connection**, save, then choose **Synchronise** beside a folder. Some providers require an application-specific password.

Start in the Cleanup Queue, make a few decisions, and preview what they would move before carrying them out.

For development, provider setup, data storage, architecture and cleanup safeguards, see the [technical reference](docs/technical-reference.md).

## Licence

[GPL-3.0-or-later](LICENSE)
