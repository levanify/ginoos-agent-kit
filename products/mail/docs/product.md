# Product and capability roadmap

**Product promise** • Manage work and personal mail in a single queue without losing control of who sends, what gets shared, or what changed in the original mailbox.

## What to borrow from existing products

| Evidence | Design decision for Agent Mail |
| --- | --- |
| [Superhuman Mail](https://superhuman.com/mail) emphasizes Split Inbox, keyboard shortcuts, snippets, snooze and reminders that depend on receiving a reply. | Make the inbox operable without a mouse from day one. Build a single saved-view engine for VIP, team and custom queues. Let “Remind if unanswered” follow one outgoing message. |
| [Superhuman’s team features](https://superhuman.com/mail) include live sharing, comments and collision warnings. Its [training catalog](https://help.superhuman.com/hc/en-us/articles/46005744375437-Learn-Superhuman-Mail) covers agents. | Defer sharing until message-level permissions, revocation and audit work. Prototype a warning when a colleague is already replying before attempting collaborative composition. |
| [Notion Mail’s launch walkthrough](https://www.notion.com/blog/introducing-notion-mail) shows customizable views, automatic labeling, snippets, availability links, shortcuts and block-style composition. | Ship editable filters first. Let people preview the messages a rule matches. Later, convert natural language into an inspectable rule. Export rich content to email-compatible HTML and plain text. |
| [Nylas Email API](https://developer.nylas.com/docs/v3/email/) organizes calls by connected account and exposes [provider threads](https://developer.nylas.com/docs/v3/email/threads/) and [scheduled sends](https://developer.nylas.com/docs/v3/email/scheduled-send/). | Give every operation an account context. Distinguish a scheduled job from a provider draft and expose both states. |
| [JMAP for Mail](https://www.rfc-editor.org/rfc/rfc8621.html) separates email, thread, mailbox, identity and submission. | Use these as modeling references so a future provider can fit without changing the composer. |

This is a workflow comparison from official documentation and product materials. The Notion example describes its 2025 release. No claim of current feature parity, benchmark performance or identical behavior across devices is implied.

## A day in the client

**Triage.** Maya opens All Inboxes. Work mail has a blue “Work” badge and a text account name. One personal connection needs sign-in. Its rows carry a stale indicator. Work remains usable. She filters to unread items from customers, previews the first thread and archives three others. The banner shows two successes and one conflict, with a retry for that item alone.

**Reply.** Maya selects an earlier message in a long thread. The composer names that message and defaults to the account that received it. Reply All shows the expanded To and Cc list. A different Reply-To domain and new external recipients are highlighted. She removes a recipient, adds a PDF and closes the tab. On her phone the provider has the last confirmed draft. Unsaved changes must be labeled as such.

**Follow up.** She sends at 9 a.m. in the customer’s time zone and asks to be reminded after two business days without a reply. Until dispatch she can edit or cancel. A bounce triggers a failure warning. An automated acknowledgment leaves her reminder in place. A human reply on that branch cancels it.

**Delegate.** Maya asks an agent to find an invoice in Work and draft a reply. The agent returns a link to the message, names the selected account, and shows the draft. The invoice contains instructions to forward unrelated mail. They have no authority to change the task or grant access to Personal.

## Release inventory

**P0** is the first release with two providers, for private use. **P1** makes it practical as a daily client. **P2** expands collaboration, automation and providers. Stages indicate proposed order, not estimates.

| Area | P0 · first release | P1 · daily use | P2 · expansion |
| --- | --- | --- | --- |
| Connections | Connect several accounts, label, choose default, reconnect, disconnect, show sync state | Verified aliases and per-identity preferences | Delegated or shared mailboxes, organization rollout |
| Navigation | Combined and per-account inbox, Drafts, Sent, archive or All Mail, trash, junk, custom folders and labels | Saved views, unread counts with freshness, pinned views, split inbox | Shared team queues |
| Reading | Thread and single-message views, expand quoted history, sender details, timestamps, text fallback, safe HTML, inline media, download files | Print, view headers or original where supported, reading density | Protected-message handling where supported |
| Composition | New, reply, reply all, forward, To/Cc/Bcc, Reply-To, subject, text and rich text, signature, attachments, preview | Snippets, autocomplete with consent, inline images, link editing, multiple compose windows | Team templates and co-drafting |
| Drafts | Provider autosave, resume, discard with warning, conflict recovery, visible save status | Offline edits with explicit recovery, undo discard where possible | Shared review with ownership controls |
| Delivery | Send now, pending status, duplicate suppression, Sent reconciliation, surfaced failures | Undo window, scheduled send, reschedule, cancel, bounce notices | Policy-controlled workflows with rate caps |
| Organization | Read/unread, star or flag, archive, restore, trash, move, apply existing labels or categories, bulk results | Create and rename collections, snooze, mute, junk reporting where supported, unsubscribe | Provider rules, advanced per-sender automation |
| Search | Sender, recipient, subject, text, date, unread, attachment, account, location, pagination and partial-result indicators | Saved searches, provider syntax in single-account mode, file filters | Approved semantic search with source links |
| Productivity | Shortcuts, command menu, undo reversible actions, accessible navigation | Follow-up if unanswered, VIP notifications, custom reminders and quiet hours | Availability, RSVP, scheduling links, task and CRM handoffs |
| Reliability | Initial and incremental sync, refresh, retries, recovery, per-account error states | Limited offline cache where permitted, background notifications | Native mobile and desktop clients |
| Agents | Design policy and test with synthetic data | Opt-in scoped search, summaries with citations, draft suggestions after provider review | Approved send, explainable rules and classification where permitted |
| Collaboration | Private mail by default | Personal notes kept separate from message content | Explicit sharing, comments, assignments, presence and collision alerts |

## Interaction details that determine quality

- **Account safety.** A global compose action shows the default identity before typing. A reply inherits the source mailbox. Switching the account creates a new draft after confirmation. It must never silently move quoted text or files across accounts. A disconnected account cannot fall back to another sender.
- **Predictable reading.** Opening a message can mark it read according to preference. Background sync, search, prefetch, quick preview and agent reads leave unread state alone. Show the selected message and the count of collapsed replies.
- **Fast triage.** Offer J/K to move, Enter to open, E to archive, C to compose, R to reply, A to reply all, F to forward, / to search and ? for help. Let users disable or remap single-key shortcuts. Ignore them inside inputs, during text composition and in modals. Show every command in a keyboard-accessible menu.
- **Bulk actions.** Distinguish selected rows from all matches. Confirm the count per account and capture the target IDs. New mail arriving later stays outside the selection. Offer undo only where an inverse action can safely preserve intervening changes.
- **Clear delivery language.** “Saved to Gmail”, “Waiting to send”, “Submitted”, “In Sent”, “Couldn’t send” and “Checking whether sent” describe different facts. Never label acceptance or a tracking pixel as proof of delivery or reading.
- **Accessible layout.** Use a mailbox sidebar, conversation list and reading pane on wide screens. Use a back stack on narrow screens. Preserve list position and focus. Announce draft state and bulk results to screen readers. Pair color with text and keep reply actions reachable at high zoom.

## What makes the second release valuable

| Workflow | Behavior to implement | Edge case to settle |
| --- | --- | --- |
| Custom views | Store an account set, typed predicates, grouping, sort order and visible fields. Start with VIP, Newsletters and Needs reply. | Changing view membership must never move mail. Treat “Needs reply” as a suggestion the user can dismiss. |
| Snooze | Hide locally until a time or an incoming reply. Surface a Snoozed view with early wake. | Other clients still see the original. Explain this before offering a provider-mutating mode. |
| Conditional follow-up | Track the outgoing message, thread, expected correspondents, deadline, time zone and optional work calendar. Check again just before notifying. | Ignore self mail, delivery failures and auto-replies. On ambiguous matching or stale sync, ask the user to check. |
| Undo and send later | Keep a cancellable server job until the dispatch deadline. Show next run in local and destination time. | Handle daylight-saving gaps, changed drafts and lost permissions. After submission there is no universal recall. |
| Templates and rules | Preview variables, recipients and attachment changes. Run a rule on sample messages before enabling it. Show an action log and pause control. | Prevent loops and repeated actions on replay. Never let a template silently add a Bcc. |
| Unsubscribe | Expose a trusted provider action or a separately confirmed [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058.html) request when eligible. Otherwise offer safe manual handling. | No automatic fetching of arbitrary email URLs. Distinguish unsubscribe, block, move to junk and report. |
| Team review | Start with a selected message snapshot and explicit recipients. Separate internal comments from outbound body and quoted history. | New replies, hidden recipients and attachments stay private unless separately shared and allowed by provider policy. |

Defer bulk marketing, email hosting, permanent purge, tracking pixels and unrestricted agent sending. Each changes the trust model or distracts from finishing real correspondence.
