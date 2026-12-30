# Managed installations

Connect each client to the same Kit MCP URL. Each app gets its own consent and revocation. Adding an app still requires connecting it. Access, Kit, Harness and the document parser are infrastructure. Only the selected product servers receive delegated passes.

## From discovery to an action

1. Register the gateway and the selected products with one Access issuer. Give every resource its own project identity and exact URL. Choose the organization in Access. A work grant covers either a fixed selection or eligible future work products. Personal Memory and publication require separate approval.
2. Configure Kit with the exact product MCP URLs. Use `KANBAN_MCP` for the board server at `/mcp`. Use `CRM_MCP` for the delegated endpoint at `/kit/mcp` after binding one workspace and explicitly linking its members. The standalone CRM endpoint already prefixes its tools.
3. Give Claude, ChatGPT, Codex and a managed Harness client the same public Kit URL. In Harness set `KIT_MCP`. Existing conversations without an explicit managed connection must be reconnected. A credential for one client never belongs in another.
4. List the available tools for that person. Kit collects bounded pages and validates the action contract. Qualified names such as `tables_read_record` identify the owner. A stale listing can help display a previously available tool. Dispatch requires a current authorized route.
5. Use the current tool result and product history to check the outcome. A disconnected client can leave an operation in an unknown state. Reuse the original operation key and identical input only for actions with an explicit replay contract. Poll an existing render by ID. For other writes, reconcile with the product first.

## Linking an object

Generate an independent 32-byte random key as hex for each installation and set `KIT_REFERENCE_KEYS`. For rotation, put the new key first and keep up to three prior keys, separated by commas. Back up the keys separately from tenant data. Removing a key invalidates references sealed with it.

For example, after reading a shared Kanban task, call `kit_reference` with this input.

```json
{ "tool": "kanban_task", "locator": { "project": "WORK", "task": "WORK-1" } }
```

Save the returned opaque string on a record as a link. To open it, call `kit_resolve` with `{"reference":"<the returned string>"}`. Kit binds the link to its deployment, organization, product resource and action version. The target authenticates the viewer again. An unavailable link conveys no data about the target. Never copy private notes or Memory into a public draft.

## Monitoring a deployment

The gateway emits structured events. To retain a local timeline set `KIT_TIMELINE_DB` to a writable SQLite path on persistent storage. Set `KIT_TIMELINE_KEYS` to a JSON object keyed by organization ID. Each value contains a `read` and a `tables` secret, each unique and at least 32 characters. Store these as server secrets. Never embed either credential in a panel.

- Fetch `GET /_kit/timeline` with the tenant reader bearer credential. Follow the returned cursor. The default retention period is 30 days.
- On the corresponding single-organization Tables instance set `KIT_OUTCOME_URL` to the HTTPS address of `/_kit/outcomes` and `KIT_OUTCOME_KEY` to the publisher credential. Only the product transaction establishes that the change committed. A successful dispatch and a committed outcome are distinct events.
- Follow a trace across endpoints. Check publication lag and the oldest undelivered outbox record during an outage. Duplicate delivery of the same outcome must produce only one entry. Keep the local event source until recovery.
- This release delivers committed outcomes from Tables. Other products vary in their local history support. Do not interpret missing telemetry as proof that a write failed.

## Checking an independent product release

Collect complete `tools/list` and `resources/list` results from a disposable workspace for each role. Remove tenant examples and secrets. Put the product ID in `product`, the first result in `catalog` and the second in `views`. Run `pnpm contract candidate.json previous.json`. Inspect any incompatible schema, missing resource or route collision before promotion. Check the public fixture with `pnpm links --public`. To run `pnpm links` with CRM, fetch the additional pinned repository with your own authorized Git credentials and build it first.

Before a rollout, restore a copy of each affected database, compare old and new clients, check organization changes, revoke access during an open view, and exercise a timed-out write. Revert endpoint configuration first if a cohort fails. Restore matching versions, storage and keys together if the prior service cannot read the migrated state. Avoid replaying the last batch blindly.
