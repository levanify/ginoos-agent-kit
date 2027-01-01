# Open-source email clients on GitHub

**Start with Zero for provider adapters, Inbox Zero for Outlook submission, Mailspring for the composer and Nextcloud Mail for background jobs.** Build an independent implementation around the two provider APIs. None of the reviewed projects establishes that a fork would solve account isolation, approval, sync and distribution requirements together.

## Scope of review

Nine GitHub repositories, reviewed December 30, 2026. Seven client projects, one small JMAP demonstration and one archived synchronization backend. Links below pin the exact revisions inspected. The review covers selected implementation files, tests, project descriptions and license notices. It does not include building the clients, running their suites, connecting live mailboxes or auditing their security. A test expresses the behavior its authors intend to protect.

| Project | Most useful evidence | Implication for Agent Mail | License evidence |
| --- | --- | --- | --- |
| [Zero](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/README.md) | TypeScript drivers, provider-specific draft integrity and quota scheduling | Closest adapter reference. Start with strict native draft round trips. | [MIT](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/LICENSE) |
| [Inbox Zero](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/README.md) | Multi-account client plus assistant, provider interface, Outlook send failure tests | Model a submission separately from later reads. Keep the assistant optional. | [AGPL v3](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/LICENSE) at root, [commercial terms](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/apps/web/ee/LICENSE.md) in the enterprise directory |
| [Mailspring](https://github.com/Foundry376/Mailspring/blob/c1b76cb4f8e04be963a77c6249ce17207964c2d7/README.md) | Electron desktop composer and local sync architecture | Validate the sender again when queuing. Define exactly when an undo timer starts. | [GPL v3 text](https://github.com/Foundry376/Mailspring/blob/c1b76cb4f8e04be963a77c6249ce17207964c2d7/LICENSE.md) |
| [Nextcloud Mail](https://github.com/nextcloud/mail/blob/d82787f9417fd239d171b9c86b1554ca58253484/README.md) | Multi-account IMAP webmail, persisted outbox and worker | Isolate failed messages and distinguish submission from filing a sent copy. | [AGPL v3](https://github.com/nextcloud/mail/blob/d82787f9417fd239d171b9c86b1554ca58253484/COPYING), README identifies AGPL-3.0-only |
| [Roundcube](https://github.com/roundcube/roundcubemail/blob/362301fb176b99cdda648626101ef7dba6320a18/README.md) | Browser IMAP client, HTML sanitization and outgoing MIME tests | Treat rendering and sending as distinct security boundaries. | [GPL v3](https://github.com/roundcube/roundcubemail/blob/362301fb176b99cdda648626101ef7dba6320a18/LICENSE.md), README specifies v3 or later with exceptions |
| [Thunderbird for Android / K-9](https://github.com/thunderbird/thunderbird-android/blob/fb74f0127de26d34b8ce0ea5897ed500ec32c389/README.md) | Unified inbox preference logic, explicit send state | Keep single-account onboarding simple and make failed sends inspectable. | [Apache 2.0](https://github.com/thunderbird/thunderbird-android/blob/fb74f0127de26d34b8ce0ea5897ed500ec32c389/LICENSE) |
| [Thunderbird desktop](https://github.com/mozilla/releases-comm-central/blob/8f0783bf3fd76350f07c86f231c5a066f640c717/README.md) | IMAP offline replay and mock Exchange transport tests | Verify server outcomes independently from local success. | [MPL 2.0 headers on reviewed tests](https://github.com/mozilla/releases-comm-central/blob/8f0783bf3fd76350f07c86f231c5a066f640c717/mailnews/protocols/exchange/test/unit/test_send.js#L1-L3) |
| [JMAP demo webmail](https://github.com/jmapio/jmap-demo-webmail/blob/5c15d70e05fa6846f77f537e727c189231e88eb7/README.md) | Compact illustration of mailbox and thread actions | Make the target of archive, read and delete explicit. | [MIT](https://github.com/jmapio/jmap-demo-webmail/blob/5c15d70e05fa6846f77f537e727c189231e88eb7/LICENSE) |
| [Nylas Sync Engine](https://github.com/nylas/sync-engine/blob/50698996aef73102ead592e8d0948c1d2edfe123/README.md) | Archived backend with logged operations and worker-claim tests | Historical design reference only. Do not deploy this archived service. | [AGPL v3](https://github.com/nylas/sync-engine/blob/50698996aef73102ead592e8d0948c1d2edfe123/LICENSE) |

## The closest two projects

### Zero · keep provider differences visible

The [driver contract](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/apps/server/src/lib/driver/types.ts#L107-L127) distinguishes a draft ID from the message ID inside it. Its [Microsoft driver](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/apps/server/src/lib/driver/microsoft.ts#L45-L110) requests Graph mail permissions and handles provider attachment types. The [draft suite](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/apps/server/src/lib/driver/draft-providers.test.ts#L71-L232) tests accepted Gmail senders, serialized From headers, attachment retrieval failures, failed Outlook updates, draft-folder cursors and the case where an Outlook item has already been sent.

**Design consequence.** Never save a replacement draft assembled from an incomplete MIME read. If one attachment cannot be fetched, preserve the original and offer retry or explicit removal. Do not delete and recreate after a failed patch. Bind pagination to an account, resource kind and query. Avoid logging a provider continuation URL.

The [quota tests](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/apps/server/src/lib/gmail-quota-client.test.ts#L62-L109) reserve capacity for live sync and interactive work during backfill. The [cost map](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/apps/server/src/lib/gmail-quota-cost.ts) illustrates why implementation examples need comparing with current documentation. Its base `messages.get` entry is 20 units. [Google’s current table](https://developers.google.com/workspace/gmail/api/guides/quotas) distinguishes metadata from full content at 20 vs 60. Budget by request format and monitor actual consumption.

The [assistant presentation test](https://github.com/Mail-0/Zero/blob/4b642dfd9890a1fdcb1b98a177fe74ca3142c445/apps/server/src/lib/assistant-approval.test.ts#L13) separates an intent and review URL from a delivery claim. Make an approval link a short-lived reference to a server-side action. Resolve it only after checking the viewer and draft revision.

### Inbox Zero · treat a provider write and a later read differently

The [email provider contract](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/apps/web/utils/email/types.ts#L181-L247) includes draft creation. Its [send surface](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/apps/web/utils/email/types.ts#L509-L523) returns message and thread references. In the [Outlook implementation](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/apps/web/utils/outlook/draft.ts#L75-L115), the code reads the conversation ID before posting the draft for sending. This avoids relying on an immediate read while the draft moves into Sent Items. The [tests](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/apps/web/utils/outlook/draft-send.test.ts#L6-L80) cover missing metadata, rejected submission and failed sent-message lookups. [Attachment operations](https://github.com/elie222/inbox-zero/blob/e7f4f579f8d1225cd9b89c3ace757bb17626be9c/apps/web/utils/outlook/draft-attachments.ts#L18-L120) include listing, upload sessions and removal.

**Design consequence.** Persist the known draft, parent and conversation references before sending. Return a submission record with a status field even if those references are already known. Treat a temporary Sent lookup failure as a reconciliation job. Do not turn it into another POST. Use Graph immutable IDs and confirm which IDs survive in live tests.

## Lessons from established clients

### Mailspring · keep the composer honest

[SendDraftTask](https://github.com/Foundry376/Mailspring/blob/c1b76cb4f8e04be963a77c6249ce17207964c2d7/app/src/flux/tasks/send-draft-task.ts#L125-L140) checks for a From address, a configured account and agreement between the sender and draft account. Its [pending attachment tests](https://github.com/Foundry376/Mailspring/blob/c1b76cb4f8e04be963a77c6249ce17207964c2d7/app/spec/stores/draft-store-send-pending-attachments-spec.ts#L55-L209) cover double-clicks, timeout, failed uploads, discarding or replacing a composer session and the undo window.

**Adopt** a visible “Waiting for attachments” state. Prevent a second submission, provide cancellation and start the undo clock only once files are ready. If an upload fails or the editor session changes, require a new send action.

### Nextcloud Mail · failures must stay local

The [worker](https://github.com/nextcloud/mail/blob/d82787f9417fd239d171b9c86b1554ca58253484/lib/BackgroundJob/OutboxWorkerJob.php) delegates to an [outbox service](https://github.com/nextcloud/mail/blob/d82787f9417fd239d171b9c86b1554ca58253484/lib/Service/OutboxService.php#L173-L242) that handles messages across accounts, filters failure states, isolates exceptions and releases clients. The [tests](https://github.com/nextcloud/mail/blob/d82787f9417fd239d171b9c86b1554ca58253484/tests/Unit/Service/OutboxServiceTest.php#L401-L531) cover previously processed messages, transmission errors and releasing clients for multiple accounts.

**Adopt** separate statuses for transmission and Sent filing. If SMTP succeeds but copying to Sent fails on a future IMAP adapter, repair only the copy. Ensure a bad attachment or expired login in one account does not block the rest of the queue.

### Roundcube · test the document that reaches the browser

The [HTML sanitizer](https://github.com/roundcube/roundcubemail/blob/362301fb176b99cdda648626101ef7dba6320a18/program/lib/Roundcube/rcube_washtml.php#L51-L220) treats CSS and remote content explicitly. Its [tests](https://github.com/roundcube/roundcubemail/blob/362301fb176b99cdda648626101ef7dba6320a18/tests/Framework/WashtmlTest.php#L30-L152) exercise links, image maps, data images, embedded objects and malformed markup. The [outbound suite](https://github.com/roundcube/roundcubemail/blob/362301fb176b99cdda648626101ef7dba6320a18/tests/Rcmail/SendmailTest.php#L16-L142) covers recipient headers, message encoding, identity and inline images.

**Adopt** synthetic rendering fixtures plus a browser-level assertion that no unapproved network request occurred. Test print, quoted replies and previews as well as the reader. Keep message HTML isolated from the application origin. Use maintained sanitization libraries instead of implementing a custom filter from scratch.

### Thunderbird for Android · account count affects navigation

The [configurator](https://github.com/thunderbird/thunderbird-android/blob/fb74f0127de26d34b8ce0ea5897ed500ec32c389/legacy/core/src/main/java/com/fsck/k9/preferences/UnifiedInboxConfigurator.kt#L8-L29) disables the unified inbox for one account, enables it at two and otherwise leaves the preference alone. Its [tests](https://github.com/thunderbird/thunderbird-android/blob/fb74f0127de26d34b8ce0ea5897ed500ec32c389/legacy/core/src/test/java/com/fsck/k9/UnifiedInboxConfiguratorTest.kt#L61-L110) distinguish those transitions. [OutboxState](https://github.com/thunderbird/thunderbird-android/blob/fb74f0127de26d34b8ce0ea5897ed500ec32c389/legacy/core/src/main/java/com/fsck/k9/mailstore/OutboxState.kt) carries attempt count, error and error time.

**Adapt** the first-to-second-account transition by offering All Inboxes once. Preserve an explicit preference through disconnect and reconnect. Show a failed item’s last attempt and explain when retry may duplicate mail.

### Thunderbird desktop · prove the remote effect

The [offline draft regression](https://github.com/mozilla/releases-comm-central/blob/8f0783bf3fd76350f07c86f231c5a066f640c717/mailnews/imap/test/unit/test_offlineDraftDataloss.js#L54-L109) waits for a server-side append after the offline manager reports completion. The [Exchange suite](https://github.com/mozilla/releases-comm-central/blob/8f0783bf3fd76350f07c86f231c5a066f640c717/mailnews/protocols/exchange/test/unit/test_send.js#L32-L64) sets up separate mock EWS and Graph servers. A [Graph case](https://github.com/mozilla/releases-comm-central/blob/8f0783bf3fd76350f07c86f231c5a066f640c717/mailnews/protocols/exchange/test/unit/test_send.js#L235-L264) checks blind recipients and a delivery-status request. Another [send-later test](https://github.com/mozilla/releases-comm-central/blob/8f0783bf3fd76350f07c86f231c5a066f640c717/mailnews/compose/test/unit/test_sendLaterMissingSentFolder.js#L21-L43) simulates a missing configured Sent folder.

**Adopt** two assertions for each mutation. First check what the UI reported. Then inspect the provider independently. A background task starting does not establish that the remote draft is safe. Include missing destinations, Bcc-only messages and delayed writes in adapter tests.

## Two smaller architectural references

**JMAP demo.** [State](https://github.com/jmapio/jmap-demo-webmail/blob/5c15d70e05fa6846f77f537e727c189231e88eb7/app/state.js#L132-L145) ties list queries to an account and mailbox and collapses threads. [Actions](https://github.com/jmapio/jmap-demo-webmail/blob/5c15d70e05fa6846f77f537e727c189231e88eb7/app/actions.js#L57-L109) distinguish thread-wide reads from mailbox-scoped archive. The example also changes read state on archive. Keep these two actions independent by default in Agent Mail. Archive should preserve unread status unless the person opts in.

**Nylas Sync Engine.** The [action log](https://github.com/nylas/sync-engine/blob/50698996aef73102ead592e8d0948c1d2edfe123/inbox/models/action_log.py#L11-L25) ties a scheduled change to a namespace and record. [Scheduling tests](https://github.com/nylas/sync-engine/blob/50698996aef73102ead592e8d0948c1d2edfe123/inbox/test/scheduling/test_syncback_logic.py#L67-L162) check worker ownership and invalid accounts. Use a durable operation record, a lease and an authorization-generation check. A single worker claiming a record still cannot prove exactly-once delivery across a network failure.

## Reuse decision

No reviewed code or assets were copied into the project. Prefer learning from behavior, reviewing the provider specifications and writing original fixtures. Before incorporating any implementation, check the exact file, dependencies, notices, modifications, linking, distribution and service model. MIT and Apache licenses carry notice obligations. GPL, AGPL and MPL have different source-disclosure conditions. AGPL can apply to modified software offered over a network. The Inbox Zero enterprise directory has separate commercial terms. A root license is only a starting point for a reuse review.
