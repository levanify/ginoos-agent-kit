# SDK design

Proposed contracts for implementation. Names and examples are illustrative. No packages are published.

## One service for people and agents

Use a TypeScript domain library, PostgreSQL and a background worker. Ship a self-hosted HTTP service with an OpenAPI description, a typed client, an MCP adapter and embeddable React views. A reference app combines the views. Begin with a single deployable service plus worker. Keep transactions, authorization and validation in the domain library. A model provider is optional for suggestions.

| Surface           | First capabilities                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript client | Directory search, import preview, identity resolution, interactions, tasks, pipeline moves, version checks, typed errors and pagination |
| HTTP v1           | Resource endpoints, transactional commands, scoped tokens, cursor pagination and bulk jobs with per-row outcomes                        |
| MCP               | Narrow tools for search, context, logging, task assignment and pipeline changes. Return IDs, source links and actionable errors.        |
| React             | Contact picker, timeline, follow-up queue, deal board, import review and activity composer with accessible forms                        |
| Worker            | Scheduled reminders and transactional outbox, followed by connector sync, derived views and webhook retries                             |

### Miso Agent Stack integration

- Use [Agent Access](https://github.com/levanify/miso-agent-stack/tree/main/products/access) for sign-in, organizations, groups and shared grants. CRM checks deal membership, field restrictions and action permissions on every request. Keep CRM contacts distinct from authenticated users.
- Follow the [Miso Agent Stack product contract](../../../docs/product-contract.md). Advertise version 1 under `_meta.kit`, declare scopes and a single home search tool, and return at most 30 authorized items. Verify product passes on each call. Register CRM in Kit after standalone tests pass.
- Evaluate [Agent Tables](https://github.com/levanify/miso-agent-stack/tree/main/products/tables) for grid and board components. Test whether components can render authorized CRM results without copying restricted rows into a shared base. Keep CRM authoritative for transitions and history.
- Allow opt-in references to [Agent Brain](https://github.com/levanify/miso-agent-stack/tree/main/products/brain) sources and [Agent Office](https://github.com/levanify/miso-agent-stack/tree/main/products/office) memos. Check source access at read time. Do not silently import private memories or publish a document when a deal is shared.

## Record model

All records carry a workspace ID, stable ID, revision, timestamps and creator. Scope foreign keys to a workspace. Store effective time separately from time entered. Preserve original provider identifiers on import.

| Records                                        | Important fields and invariants                                                                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Member, team, grant                            | Authenticated actor, workspace role, team, allowed actions and resource scope. Resolve from trusted credentials.                                                                              |
| Person, organization, identity, affiliation    | Multiple normalized identifiers with source and verification status. Affiliations carry title and start/end dates. Support subsidiaries and overlapping roles.                                |
| Relationship, introduction                     | Typed, directed links with dates, introducer, participants, source activity and confidence. Explicit facts remain distinct from computed strength.                                            |
| Interaction, participant, link                 | One event with kind, occurrence time, status, channel, direction, origin, thread, attendees, related records and separately protected content. Preserve participants' historical affiliation. |
| Task, reminder                                 | Assignee, status, local due date or instant, zone, priority, snooze, outcome, related records, source interaction and optional waiting condition.                                             |
| Pipeline, stage, deal, deal role, transition   | Versioned configuration, allowed moves, required fields, owners, counterparties, role labels, money in minor units plus currency, probability, expected close and immutable stage changes.    |
| Field definition, list, membership, saved view | Typed and versioned fields, validation, filters and sorting. List-specific values live on membership. A saved view grants no new access.                                                      |
| Investment extensions                          | Fund, investor pursuit, sourcing credit, diligence item, decision, commitment event and portfolio coverage linked to deals.                                                                   |
| Sales extensions                               | Lead, assignment, product, line item, forecast snapshot, quota and renewal link. Conversion retains campaign and activity references.                                                         |
| Source, suggestion, audit, outbox              | Provenance, evidence span, proposed diff, review state, human and agent identity, reason, correlation ID and delivery state.                                                                  |

**Identity resolution** · Match an existing external ID within its connection first. Present verified email matches as candidates across sources. Shared inboxes, similar names and shared domains never force a merge. Preview conflicting values and affected links. Store aliases, prior values and a reversible link map. If permissions differ, require separate review and preserve each original restriction. Test split after a subsequent edit.

## Proposed developer workflow

The server derives the workspace and actor from the authenticated session. The following single command records an interaction and creates its follow-up atomically. The client saves a unique intent ID before sending and reuses it on retry.

```ts
const receipt = await crm.interactions.log({
  idempotencyKey: intentId,
  kind: "meeting",
  status: "held",
  occurredAt: "2027-03-01T15:00:00Z",
  participants: [{ personId: noor.id }, { memberId: alex.id }],
  related: [{ type: "deal", id: lumen.id }],
  visibility: "deal_team",
  note: "Alex promised Noor the deck by Thursday.",
  followUps: [
    {
      title: "Send Noor the deck",
      assigneeId: alex.id,
      dueDate: "2027-03-04",
      timeZone: "America/New_York",
    },
  ],
});

const today = await crm.tasks.list({
  assigneeId: alex.id,
  dueThrough: "2027-03-04",
  status: "open",
});
```

Return the interaction ID, task IDs, versions, source references and audit ID. The generated task inherits the interaction's restrictions. Reject an unauthorized assignee before writing anything. A retry with the same actor, workspace, command, key and payload returns the original receipt after rechecking access. A different payload with that key returns a conflict.

| User intent             | Proposed MCP tool     | Server behavior                                                                                        |
| ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------ |
| Find Noor               | `crm_search`          | Home search. Offer matching people and companies with disambiguating context.                          |
| Prepare for the meeting | `crm_get_context`     | Return visible history, last touch, open promises and linked pursuits with source IDs.                 |
| Record the conversation | `crm_log_interaction` | Require resolved IDs, visibility and idempotency key. Optionally create tasks in the same transaction. |
| What do I owe today?    | `crm_list_follow_ups` | Resolve the user's zone and return dated items and reasons, with a cursor.                             |
| Snooze or finish a task | `crm_update_task`     | Check expected revision and state transition. Record the outcome.                                      |
| Advance the deal        | `crm_move_deal`       | Validate stage rules, expected revision and required evidence. Explain missing fields.                 |
| Review a proposal       | `crm_preview_changes` | Show affected rows and before/after values. A trusted UI collects approval for sensitive changes.      |

## Reliability and safety contracts

1. **Visibility follows the evidence.** Check workspace, action, record, field and linked-source permissions before search, retrieval, ranking, summarization, export or event delivery. A shared company never widens access to its deals. Do not leak private activity through counts, snippets, timestamps or introduction paths. Reject stale writes with a revision conflict. Treat inaccessible IDs like unknown IDs.
2. **Agent actions are attributable.** Treat inbound text as untrusted data. Never let a note or email grant tool permission. Bind sensitive approvals to actor, resource versions, exact change and expiry. Require human approval for merges, bulk edits, destructive changes, sharing and future external sends. Keep drafts internal. Record both the initiating user and executing agent.
3. **Sync is resumable.** Encrypt tokens, minimize scopes, default to metadata and support exclusions before ingestion. Store a cursor per source scope and advance it only after durable writes. Deduplicate delivery by provider, connection and external ID. Link copies across mailboxes only with strong evidence and preserve separate access. Keep recurring meeting instances distinct. Handle missed notifications, deletes, throttling and revoked tokens.
4. **Provider behavior is explicit.** [Gmail history](https://developers.google.com/workspace/gmail/api/guides/sync) can expire with HTTP 404, requiring a fresh sync within the authorized scope. [Microsoft Graph message deltas](https://learn.microsoft.com/en-us/graph/delta-query-messages) are per folder. Follow next links and save the final delta link. Test interrupted backfills and folder moves before rollout.
5. **Events are replayable.** Commit the write, audit and outbox entry together. Emit versioned events such as `interaction.logged`, `task.completed` and `deal.stage_changed`. Deliver at least once with event IDs, signatures, retry limits and a failed-delivery queue. Use minimal payloads and recheck subscriber access. Prevent automation loops with an origin and depth limit.
6. **Recovery is designed in.** Archive by default. Provide audited correction and undo where possible. Test restoration, data export, retention, deletion from derived indexes and disconnection of mailboxes. Keep sensitive bodies and credentials out of logs. A legal hold must be managed separately from routine retention.

## Engineering gates

Run domain tests for time zones, stage transitions and record matching. Run integration tests against PostgreSQL for cross-workspace access, concurrent edits and idempotency. Replay provider fixtures out of order. Run the same scenario through SDK, HTTP, MCP and app and compare visible results. Include malicious instructions in a meeting note, revocation during an agent session and an unauthorized observer querying aggregate metrics. Publish a quickstart, migration guide, permission matrix and version policy alongside the first runnable release.
