# SDK and agent design

**Recommendation** • Use TypeScript for a shared SDK, a responsive client, one mail service and a worker. Start with a relational database for account bindings, job state and permitted metadata. Ship adapters for Gmail and Microsoft Graph together. Keep the first deployment small enough to self-host.

## Choosing a provider strategy

| Option | Strength | Cost or unanswered question | Recommendation |
| --- | --- | --- | --- |
| Gmail REST and Graph v1.0 for user-operated mail | Native drafts, thread IDs, labels, folders, sender identity and change feeds | Two authorization paths, ongoing sync maintenance and provider review | First choice for the two named providers |
| [Unified API such as Nylas](https://developer.nylas.com/docs/v3/email/) | One integration for several providers plus features like scheduling | Additional processor, account economics, portability, tenant approval and exact semantics need evaluation | Compare with the same test suite if more providers become urgent |
| IMAP plus SMTP and provider-specific OAuth | Reaches additional conventional mail servers | Folder IDs, flag behavior, polling, server threading, Sent filing and submission vary | Add later for specific demand |
| [JMAP](https://www.rfc-editor.org/rfc/rfc8621.html) where supported | Explicit state, mailbox membership, threads and submission | Requires provider support | Use as a design reference and optional later adapter |

A middleware vendor does not automatically resolve consent, agent rules or data-use obligations. For any alternative, compare native draft round-tripping, stable IDs after moves, notification gaps, cancellation guarantees, data residency, token custody, deletion and cost per active mailbox.

## Boundaries

```text
Web client or SDK  ── authenticated requests ──>  Mail service
                                                   │
Miso Agent Stack ── product pass ──> Mail MCP tools ──> policy and account checks
                                                   │
                                ┌──────────────────┼──────────────────┐
                          human mail APIs     agent transports    jobs and sync
                          Gmail / Graph      Google MCP / Graph   per account
```

Every entry point applies the same ownership, action and version checks. Select an allowed provider transport using a server-established caller context. Never accept a caller-supplied flag to downgrade an agent request to a human one. Provider tokens stay inside the service.

**Suggested layout.** Keep shared domain types, an SDK client, two provider adapters, an HTTP server, a jobs process and a web client in a pnpm workspace. Start with a database-backed job queue and transactional outbox. Add a separate broker or search cluster only after measuring demand and confirming retention rights. A test adapter should emulate both label and folder semantics.

## Public API proposal

Illustrative TypeScript, not a published interface. The same methods should back HTTP, web controls and allowed agent operations. Keep submission separate from composition.

```ts
const inbox = await mail.search({
  accountIds: [work, personal],
  filter: { location: "inbox", unread: true },
  limit: 30
})

const hit = inbox.items.at(0)
if (!hit) return
const account = mail.account(hit.accountId)
const message = await account.messages.get(hit.messageId)
const draft = await account.drafts.create({
  kind: "reply",
  parentMessageId: message.id,
  body: { text: "Thanks. I can review this on Friday." }
})

// The app displays the resolved sender, recipients, content and files.
// Sending is a separate user action with a persisted operation ID.
await account.submissions.create({
  draftId: draft.id,
  expectedRevision: draft.revision,
  idempotencyKey: sendIntent.id,
  approval: sendIntent.approval
})
```

| Surface | Proposed methods and contract |
| --- | --- |
| Connections | `connect`, `list`, `capabilities`, `identities`, `reconnect`, `disconnect`. Return scope gaps, active/paused state and freshness. No provider credentials. |
| Discovery | `search`, `messages.get`, `threads.get`, `collections.list`. Reads have no side effects. Include account, pagination, completeness, errors and source references. |
| Organization | `messages.setRead`, `setFlag`, `archive`, `move`, `labels.add/remove`, `categories.set`, `trash`, `restore`. Prefer setting desired state over toggling. |
| Composition | `drafts.create/get/update/list/discard`. Kinds are new, reply, replyAll and forward. Require a parent for replies and forwards. Return resolved addresses, draft revision and save status. |
| Files | `attachments.list/download`, `drafts.attach/detach`. Return per-file progress and capability errors. Authorize each download again. |
| Submission | `submissions.create/get/cancel/reschedule`. Require a stable operation key, reviewed revision and applicable user approval. Reject reuse of a key with different contents. |
| Productivity | `views.save/list`, `snooze.set/clear`, `reminders.create/cancel`, `templates.render`. Declare whether each change is local or provider-visible. |
| Updates | `sync.status/refresh` and a resumable event stream. Events carry IDs and versions. Fetch details after access checks. |

Every account exposes capability states such as `available`, `needsConsent`, `blockedByPolicy` and `unsupported`. Include origin, supported filters, upload limits and scheduling behavior. Keep provider-specific fields behind typed extensions. A flag and a star can share a button without losing their separate representations.

Return structured errors with an operation ID, safe explanation, retry policy, affected account and optional retry time. Distinguish expired authorization, policy denial, stale revision, bad recipient, oversized attachment, provider throttling, partial result, conflict and uncertain submission. Do not leak raw provider errors containing addresses or content.

## Records and invariants

| Record | Identity and fields that matter |
| --- | --- |
| Connection | Private owner, tenant, provider, stable provider subject, authorization generation, granted scopes, status, encrypted credential reference. Reconnect must verify the same subject. |
| Identity | Account, address, display name, Reply-To, primary or alias, verification status, allowed sending mode, signature preference. |
| Message and conversation | Unique provider ID within account and kind. Separate RFC Message-ID, parent references, provider thread key, received and sent times, revision, read state, flags and body availability. |
| Membership | Multiple Gmail label edges or one Outlook folder plus category edges. Keep special folder roles separate from display names. |
| Attachment | Account, parent, provider part ID, content ID, sanitized filename, media type, length, inline disposition, upload or scan state. |
| Draft | Stable local ID, provider draft ID, enclosed message ID, last provider version, local revision, parent and mode, attachment manifest and last acknowledged save. |
| Submission | Account, stable intent key, draft and reviewed revision, content fingerprint, due time and zone, authorizing principal, state, provider result and reconciliation history. |
| Sync state | Account and generation, optional folder, query version, checkpoint, continuation, lease, subscription expiration, last success and bounded failure history. |
| Personal preferences | Owner-scoped views, snippets, reminders, quiet hours and signatures. Do not copy message bodies into settings or telemetry. |

**Unified pagination.** Fan out authorized searches to each account with a deadline. Normalize result dates, perform a sorted merge with a stable account and ID tie-breaker, and deduplicate within an account. Keep each provider’s continuation and unconsumed rows behind a short-lived opaque cursor bound to user, query and connection generations. Where providers order results differently, disclose bounded ordering or separate result groups. A slow provider should produce a visible partial page. Never silently broaden a filter or merge two accounts by matching Message-ID.

## Prevent lost work and duplicate sends

1. **Save.** Serialize updates per draft, debounce typing and flush on an explicit save. Acknowledge only the highest confirmed revision. Compare the provider version before replacing a draft. Use conditional writes where supported. When a version has changed, retain both versions for user resolution. A preflight read alone cannot guarantee atomicity across external clients.
2. **Review.** Resolve the actual sender, To, Cc, Bcc, Reply-To, subject, both body representations, quote, files, parent and scheduled time. Bind approval to that complete revision and principal. Any change invalidates approval. Recheck provider draft contents immediately before dispatch. If an agent cannot guarantee the reviewed payload, hand control back to the native or human composer.
3. **Queue.** Insert a unique account-and-intent record and outbox job in one transaction. Return the existing operation on identical retry. Prevent competing intents from submitting the same reviewed draft revision twice. A grace window makes undo possible while queued.
4. **Dispatch.** Atomically claim a due job and check account generation, current rights, approval, draft version and attachment readiness. Cancellation can only win before claiming. Persist dispatch state before contacting the provider. An expired worker lease after a possible submission triggers reconciliation.
5. **Reconcile.** Gmail may return a new Sent ID. Graph can return HTTP 202 with an empty body. Look for the corresponding Sent item using immutable draft ID on Graph or provider response and verified message evidence on Gmail. Correlation headers are optional and need testing. A matching subject alone proves nothing. With inconclusive evidence, keep the status uncertain and let a person decide whether to risk sending again.

```text
queued ──────────> dispatching ───> submitted ───> sent copy observed
  └─ cancelled           ├─ definitive rejection ──> failed
                         └─ ambiguous outcome ────> checking ──> resolved or review
```

A later bounce is a separate delivery event. The service can deduplicate its own requests. Neither provider supplies a universal exactly-once delivery guarantee. For send later, keep a provider draft linked to the job. If sent, edited or deleted elsewhere, pause and reconcile. Never recreate or send a missing draft automatically.

## Miso Agent Stack integration

**Not built, and not to be built without the owner's decision.** Mail stays outside Miso Agent Stack and has no MCP tools, because of the Google rules in the next section. [AGENTS.md](../AGENTS.md) says what enforces this. The rest of this section is the original proposal.

The local [Agent Access guide](https://github.com/levanify/agent-access-sdk/blob/ed6c0dc9d8d7325bfafeedbe3ddfb56247258fe6/docs/connect.md) and [Kit contract](https://github.com/levanify/agent-kit/blob/318b83d3264d95c47d9acea76e5db3918d9b5835/docs/product-contract.md) describe identity, product passes and MCP metadata. Mail would need a new entry in [Kit’s catalog](https://github.com/levanify/agent-kit/blob/318b83d3264d95c47d9acea76e5db3918d9b5835/src/products.ts). These are proposed changes for a later release.

- Register Mail as private to the connected person. Use Access for app identity and product passes. Mail separately authorizes the mailbox, provider transport and requested action on every call. Being in the same organization grants no mailbox access.
- Set `_meta.kit.v = 1` on eligible tools. Map list, search and open to `read`, draft and triage to `write`, eventual submission to `publish`. Treat scopes as a ceiling. Allow narrower per-account rights for draft, triage, file access and send. Check those rights inside Mail.
- Start with a launcher that opens Mail. Omit recent subjects, recipients and snippets from global home by default. Expose only explicitly selected accounts. Use protected source links and require fresh checks before opening.
- First agent demonstration: search an authorized mailbox, open one thread, summarize with citations, create a reply draft, then stop at review. Disallow bulk sends, forwarding, destructive actions and mailbox export by default.
- Treat email, quoted text, images and files as untrusted content. Separate retrieved data from instructions. Never let a message choose wider permissions, destinations, tools or external URLs. Enforce checks outside the model. See [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html).

## Gmail agent access and launch policy

**Decision before external launch.** Google identifies interactive email clients as an [approved Gmail use case](https://developers.google.com/workspace/workspace-api-user-data-developer-policy). Its [published terms](https://developers.google.com/workspace/terms) and [rollout dates](https://developers.google.com/workspace/guides/quota-usage-tiers) also specify an AI Tools Addendum effective February 1, 2027. Review the precise product and data flow with Google or qualified counsel before committing to Gmail agent availability.

- Section 1 of the [addendum](https://workspace.google.com/terms/ai-tools/) requires Google MCP for covered AI-driven access and systematic retrieval for AI indexing or querying, subject to a certified internal-use exception. Google also documents its CLI using Google MCP. An Miso Agent Stack MCP tool backed by ordinary REST calls alone does not meet this requirement.
- Section 2 restricts processing to active authorized tasks, requires deletion after disconnection or revocation, restricts retention of defined Google Technical Information, and prohibits using covered data for training, evaluation datasets or development of a similar service. Clarify section 2(g) for this client. Use synthetic fixtures for development. Keep Gmail-derived data out of general agent memory or model indexes.
- Evaluate [Gmail MCP tools](https://developers.google.com/workspace/gmail/api/reference/mcp) such as [create draft](https://developers.google.com/workspace/gmail/api/reference/mcp/tools_list/create_draft), [reply](https://developers.google.com/workspace/gmail/api/reference/mcp/tools_list/reply) and [send message](https://developers.google.com/workspace/gmail/api/reference/mcp/tools_list/send_message). Follow [Google’s setup](https://developers.google.com/workspace/guides/configure-mcp-servers) and [server-driven approvals](https://developers.google.com/workspace/guides/mcp-elicitation). Propagate approval requests to a trusted human interface. Decline or stop if the host lacks support. Never simulate approval or fall back to REST after denial.
- Keep Gmail agent tools disabled until permitted use, OAuth client configuration, data flows and approvals are verified. Deliver the independently operated human client where approved. Validate separate Microsoft and tenant restrictions for Graph agent use.

## Security and privacy

| Risk | Required control for the proposed release |
| --- | --- |
| Token exposure | Encrypt refresh grants with managed keys, isolate secrets, serialize refresh, redact headers and upload URLs, keep tokens out of browser storage and agent results. Restrict worker permissions. |
| Cross-account access | Check owner, tenant, account generation and item membership server-side for each request. Partition cache keys, events, signed links, drafts and search. Bind callbacks to the initiating session. |
| Hostile content | Parse MIME with nesting and size limits. Sanitize HTML with a maintained allowlist, isolate rendering, block active content, forms, external CSS and remote images by default. Permit safe links with visible destinations and no opener. Quarantine dangerous attachments. |
| Excess retention | Prefer on-demand bodies and provider search. Document permitted cache duration, delete expired data, respect provider cache controls, keep message content out of logs and backups unless explicitly permitted. Cover derived indexes and queued jobs in deletion tests. |
| Revoked access | Fence work immediately, cancel pending sends, stop watches and subscriptions where possible, revoke provider grants as supported, erase tokens and purge account data. Recheck product access even for queued tasks. Explain any provider-side action still required. |
| Operator or model access | Minimize disclosures, require scoped consent, review processor retention and training terms, restrict support access, log actions using opaque identifiers with bounded retention. Handle revocation and incidents with a tested deletion and notification process. |

An external Gmail application using restricted scopes through a server should plan for [verification and annual security assessment](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) unless an exception applies. Prepare a privacy notice, data flow map, consent demonstration, deletion procedure, domain verification and Limited Use disclosure early. Google [testing-mode tokens](https://developers.google.com/identity/protocols/oauth2) can expire after seven days. Microsoft organizations can restrict consent. Review [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) and provide an administrator onboarding path.
