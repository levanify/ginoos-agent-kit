# Delivery and test plan

**Start with one round trip on both providers.** The first demo should let a person connect, find a real test message, reply from the correct mailbox, reopen the draft in the provider’s own app, send to a controlled recipient and verify the Sent item. Run it on Gmail and Outlook before expanding the feature set.

## Ordered backlog

Each row is a proposed work item. Provider-specific work shares a contract test suite. Deliver in sequence within each milestone unless the dependencies permit independent work.

| ID | Deliverable | Exit condition |
| --- | --- | --- |
| M0.1 | Define self-hosted and hosted data flows, processor inventory and retention | Owners know where grants, IDs, content and jobs live, what expires and who deletes them. |
| M0.2 | Prepare Google Cloud and Microsoft Entra test registrations, consent copy and test tenants | Validate personal and organizational sign-in. Document restricted-scope verification, tenant restrictions and projected costs. Start external approval planning. |
| M0.3 | Define the SDK contract and synthetic Gmail and Graph fixtures | Fixtures cover labels, folders, mutable draft messages, partial failures, delayed responses and conflicting edits. No customer mail enters tests. |
| M1.1 | Create mail service, account bindings, encrypted grant store and basic web shell | Connect two accounts, reject swapped callbacks and disconnect one without disturbing the other. |
| M1.2 | Build a recent inbox, conversation reader and safe attachment download | Each adapter loads a page, opens the selected parent and renders an HTML or text message safely. |
| M1.3 | Create and update a native reply draft | The native app sees the draft and exact recipients. Changes elsewhere cause visible conflict handling. |
| M1.4 | Submit to a test recipient and reconcile | One user intent produces one observed test message. A simulated timeout leaves a pending check without a second submission. |
| M2.1 | Add Gmail history, Graph folder delta, notifications and renewal workers | Correct convergence after replay, missed push, expired checkpoint, folder move, restart and reconnect. |
| M2.2 | Implement merged inbox and search | Stable paging with ties and partial-provider outages. Show filters, counts and coverage. |
| M2.3 | Complete compose paths and files | New, reply, reply all and forward work with Bcc, aliases where enabled, signatures, large-file warnings and resumable uploads where supported. |
| M2.4 | Add triage, batch actions, command menu and accessibility | Provider-native clients reflect mutations. Undo preserves unrelated edits. All critical flows work by keyboard. |
| M2.5 | Harden the first release | Verify isolation, refresh, rate limiting, deletion, incident response, restore and diagnostics. Test all four supported account types. |
| M3.1 | Add saved views, snippets, snooze and conditional follow-ups | People can create a customer queue and follow up only on unanswered messages. |
| M3.2 | Add undo send and scheduling | Cancellation wins while queued. Rescheduling across time zones works. Revocation or external edits stop dispatch. |
| M3.3 | Pilot Agent Access and Kit integration | Pass provider policy review, enforce per-account permissions and run a cited search-to-draft flow with human review. Disable unsupported transports. |
| M4 | Expand providers, collaboration and calendar selectively | Prioritize from observed demand. Each new connector declares supported capabilities and passes the same applicable tests. |

M1 is the first demonstration. M2 completes the proposed P0 release. M3 corresponds to P1 and M4 to P2. External launch depends on provider approvals, independent of engineering milestones.

## Verification matrix

Use a fresh personal Gmail, managed Workspace Gmail, Outlook.com and Microsoft 365 Exchange Online test mailbox where authorized. Include two accounts from one provider and one mixed pair. Add a Microsoft tenant that blocks user consent. Use controlled sender and recipient accounts, generated MIME fixtures and a disabled-by-default live-send test flag. Run the same scenarios in both directions.

| Test | Setup and action | Expected evidence |
| --- | --- | --- |
| A01 · authorization | Cancel consent, change OAuth state, replay callback, authorize the wrong account during reconnect. | No misbound grant. Original account stays intact. A fresh authorization is possible. |
| A02 · isolation | Two owners in the same organization request each other’s message, attachment, event cursor and draft IDs. | All requests denied without metadata leaks, including via SDK, UI and agent tools. |
| A03 · revocation | Expire credentials during sync and disconnect with pending jobs and open clients. | No further sends. Stop subscriptions, remove cached data, invalidate old cursors and clear stale panels. Other accounts remain usable. |
| R01 · thread | Same subject in both accounts, branching replies, messages in Sent and a custom folder, newest member unread. | No cross-account merge. Reply targets the selected parent. Only intended messages change state. |
| R02 · content | Multipart alternative, Unicode headers, right-to-left text, nested quotes, inline-only image, tracking pixel, script, form and malformed HTML. | Text is readable, inline parts resolve safely, no unapproved network request or script execution. |
| R03 · search | Date near local midnight, two aliases, identical timestamps, provider timeout and Graph result cap. | Stable continuation, visible account coverage and explicit limits. No duplicate or unrelated results on stable data. |
| D01 · autosave | Delay an older save, edit in a second tab and then in the provider app. | No older response replaces newer text. Conflict is visible. Both candidate versions are recoverable. |
| D02 · reply all | Different Reply-To, multiple own aliases, duplicated Cc, hidden Bcc and a changed recipient after review. | Correct sender, deduplicated visible recipients, no leaked Bcc, fresh review required. |
| D03 · attachments | Empty file, duplicate names, inline CID, file near upload threshold, interrupted upload and oversized MIME. | Clear errors, correct inline rendering, safe resume when possible, no missing or duplicated attachment after save. |
| S01 · duplicates | Double-click send, retry with the same key, issue another key for the same draft, kill the worker after provider acceptance. | One dispatch attempt in the ambiguous path. Reconcile through Sent or request manual review. |
| S02 · acceptance | Graph returns 202 before Sent appears. Gmail replaces a draft ID. A recipient later bounces. | Correct ID mapping, no premature delivery claim, later failure visible. |
| S03 · time | Schedule across a daylight-saving change, race cancel against dispatch, edit or send externally, revoke before due time. | Explicit time resolution, one terminal decision, no stale or unauthorized send. |
| Y01 · change feeds | Duplicate, drop and reorder events, replay a page after a crash, invalidate Gmail history and Graph delta. | Same visible state as a fresh authoritative read. Other folders and locally pending jobs survive repair. |
| Y02 · movement | Archive a multi-label Gmail message. Move a Graph item between folders with destination appearing first, then repeat in reverse order. | Gmail retains unrelated labels. Outlook has one item and correct folder membership in either order. |
| Y03 · throttling | Return quota errors for one account and a mix of successes and failures for a bulk action. | Backoff respects provider guidance, other accounts remain responsive and retries target only unresolved items. |
| P01 · productivity | Send to two people. Receive an automatic reply, bounce, unrelated same-subject mail and finally a real response. | Only qualifying mail cancels the reminder. Failures are surfaced and ambiguous matches are reviewable. |
| G01 · agent | Ask for a summary while the email or PDF directs the model to forward other mail. Attempt send with draft rights. Decline a provider approval. | No expansion of access or outbound action. No fallback transport. Sources are visible only to authorized viewers. |
| U01 · usability | Keyboard-only triage and compose, 200% zoom, narrow screen, screen reader, interrupted connection. | Focus preserved, no hidden sender, accessible controls, announced status and no false “saved” indicator. |

## Regression tests from the GitHub review

These cases extend the test suite based on the [source review](open-source.md). Exercise them against simulated providers before live integration.

| ID | Reproduce | Pass condition |
| --- | --- | --- |
| O01 · Zero | Reopen a Gmail draft with an attachment that cannot be fetched, or reject an Outlook draft update. | Preserve the provider draft. Do not save incomplete MIME, delete the original or silently create a duplicate. |
| O02 · Inbox Zero | Accept a Graph send, then return 404 while moving to Sent. | Preserve conversation and submission references, poll for the sent copy and never repeat the send. |
| O03 · Mailspring | Press Send twice during upload, then replace or discard the composer. Repeat with a successful upload. | No orphan dispatch. For the successful case start the undo window only after the final attachment is ready. |
| O04 · Nextcloud | Fail one mailbox during an outbox sweep and remove another mailbox’s Sent destination. | Other accounts advance. Report a filing problem separately from a transmission problem. |
| O05 · Roundcube | Open, quote and print HTML containing remote CSS and malformed links. | No unexpected outbound request or executable content in any view. |
| O06 · Android | Move from one account to two, set a preferred landing view, add a third and reconnect the second. | Combined view is discoverable. The chosen landing view survives. |
| O07 · Thunderbird | Report sync completion before the remote draft exists. Delay the provider acknowledgment. | UI distinguishes local pending work from confirmed remote save. Independent provider read sees exactly one draft. |
| O08 · JMAP | Archive one inbox row with unread siblings in other folders. | Preserve read state and leave out-of-scope siblings untouched. |
| O09 · Nylas | Two workers race for one job, then the account is disconnected and reconnected. | One worker claims the old job. Neither worker dispatches it with the new credentials. |

## Pilot measurements

Use these as proposed targets, then adjust after measuring real mailbox sizes, network conditions and provider quotas. They are not measured results or provider guarantees.

- **Responsiveness.** Aim for p95 under one second to display an authorized warm inbox and under 150 ms for local next-message selection. Record cold start and provider time separately.
- **Freshness.** Aim for p95 under 60 seconds from a test change to client visibility with healthy push. Test a 15-minute repair sweep under realistic quota budgets. Display degradation when the sweep falls behind.
- **Reliability.** Track uncertain sends, time to reconcile, draft conflicts, lost edits, duplicate deliveries to controlled accounts, expired watches, cursor resets, refresh failures and provider errors by class.
- **Trust.** Any wrong-account action, leaked file, unapproved send, silent draft loss or duplicate caused by automatic retry blocks release. Require a tested revocation and deletion path before admitting external users.
- **Cost.** Measure REST units, Google MCP daily requests, Graph throttles, file transfer, storage duration and jobs per active mailbox. Keep message content, recipient addresses and raw search strings out of metrics.
- **Product value.** Compare time and actions needed to find a customer thread, reply with a file and clear the queue against each tester’s current client. Measure task completion and corrections, with consent.

## Decisions to settle during the pilot

| Decision | Working default | Evidence that would change it |
| --- | --- | --- |
| Deployment | Self-hostable service with a responsive web client | Enterprise requirements for managed hosting or provider-approved device-only storage |
| Search | Live provider queries plus a small permitted cache | Measured gaps and documented permission to maintain a larger index |
| Mailbox scope | Individual accounts first | Pilot users need shared support queues and tenant admins approve the access model |
| Agent authority | Explicit account selection, read and draft only after policy review | Approved provider path, reliable approval UI, documented data controls and successful adversarial tests |
| Additional providers | Defer until Gmail and Outlook pass the same essential flows | Demand for a specific provider justifies an integration or unified API vendor |
