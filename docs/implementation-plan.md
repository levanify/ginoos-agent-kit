# Agent Kit implementation plan

**Written on 28 December 2026, before the first version.** What exists now is in the [README](../README.md).

**Decision requested.** Approve the boundaries, delivery order and release criteria below. The first working release would connect Office through one Agent Kit endpoint. The second would add Sites to the same installation. Both releases must prove that a person can open the same work in Claude and Codex.

**Office is one product.** Enabling it always enables spreadsheets, documents and slide decks together. There is one Office installation, entitlement, permission group and plugin integration. File types remain useful for rendering and editing. There is no per-format commercial or deployment switch. Existing Office PDF preview behavior stays unchanged.

### Suggested review order

| Question | Where to look |
|---|---|
| What would we ship first? | Sections 1 and 7 describe the Office pilot and the second-product rollout. |
| What becomes shared, and what stays in each product? | Sections 2–5 assign repository ownership and define individual work packages. |
| How does a customer add products or back out? | Section 6 covers installation, account linking, upgrades and rollback. |
| What must be demonstrated before release? | Sections 8–10 list the test scenarios, unresolved risks and source evidence. |

## 1. What customers will experience

A customer starts with Office. An administrator deploys Agent Access, Agent Kit and Office, connects the company identity provider and grants the Finance group Office access. Alice connects Claude to the company's Agent Kit URL, selects her organization and authorizes the application. She can create a workbook, turn its results into a document and make a deck. She can edit in the side panel while Claude works.

Alice later connects Codex to the same URL. She may already have a browser sign-in session. Codex still needs its own revocable authorization. It finds the same workbook by name or recent activity, reads its latest permitted changes and continues editing. No model-to-model transcript transfer or file export is required.

When the administrator adds Sites, Alice keeps the same URL, account and Office files. Sites becomes usable once the administrator and the connection's grant allow it and the host has discovered its tools. A colleague with no Sites entitlement continues to see only Office. Nobody inherits access to someone else's files or personal memory through installation.

### Release promises

| Promise | Proof required |
|---|---|
| One connection per host and organization | Create all three Office formats after one authorization. Reopen them after restarting the host and refreshing credentials. No product login in the panel. |
| The same underlying work | Claude → Codex → Claude preserves the product's original resource ID, history, permissions and saved edits. Repeat in the opposite direction. |
| Useful beside chat | A real host shows the authorized work, supports selection and refresh, and provides the product's core interactions. Record when the host instead chooses inline or fullscreen. |
| Safe concurrent editing | Independent changes survive. Overlapping changes cannot silently replace another person's work. A retry cannot duplicate a successful write. |
| Gradual adoption | Add, disable and re-enable a product without changing the Kit URL or migrating unrelated data. Keep existing standalone deployments viable. |
| History instead of transcript sharing | A fresh conversation can determine what changed from the current resource, permitted history, comments and change descriptions alone. No requirement for Brain, Memory or Harness. |

### Limits to communicate before launch

- The shared object must live in an Agent Kit product. Existing native Claude Artifacts, ChatGPT files and third-party workspaces require explicit import where supported. A native artifact does not become a live Kit resource automatically.
- Each host controls its own installation, consent, discovery, panel placement and organization policy. The plugin can request a panel. It cannot guarantee that every account or window gets one.
- A chat can edit through authorized tools even if the host cannot render a panel. Text and an authorized link are the fallback. Passing the fallback test does not qualify the panel.
- Existing editors differ in scope and maturity. The plan defines essential embedded workflows. Full desktop editor parity, arbitrary website execution, and automatic recovery of unrecorded intent are outside the first release.

## 2. Repository and runtime boundaries

Use this repository for the shared integration. Keep each product's independent build, version, migrations and release process.

```text
Claude Desktop                 ChatGPT / Codex desktop
     │                                   │
     └──────────── HTTPS /mcp ───────────┘
                        │
                 Agent Kit server ───── Agent Access
                 routing + discovery    identity, grants, delegation
                        │                       │
            product-specific requests     validate as the user
                        │                       │
        ┌─────────┬─────┴──────┬──────────┬─────┴───┬─────────┐
      Office    Sites       Tables    Whiteboard  Brain   Memory
        │         │            │          │         │       │
      Each product owns its editor, decisions, history and storage.

Agent Harness is an optional MCP client of the same endpoint.
```

**Default deployment.** Use a small stateless Kit server with an explicit list of enabled product services. Use their existing MCP operations over private HTTP with product-specific delegated credentials. Add a small product integration contract for discovery, launch and compatibility. Run those same services together in Docker Compose first. Larger deployments can move a service to another host without changing the public URL. Do not build a second in-process execution path in the first release.

**Data ownership.** Use existing product storage for all content. Keep operational routing instances replaceable. If last-opened recents require storage, use a separate small table scoped to the Kit deployment. Keep the connection usable if recents are unavailable.

**Standalone deployment.** Each SDK keeps its own endpoint, tools, supported sign-in method and application. Shared libraries can be consumed without running a Kit server. A customer who expects to expand should start with Kit in front of Office. A pre-existing standalone installation may need a one-time connection to the new URL. Never silently repurpose an existing OAuth audience.

### New repository layout

| Proposed path | Owns | Must stay out |
|---|---|---|
| `packages/contracts` | Versioned module manifest, resource reference, search result, history summary, capability and error schemas, validation fixtures | Product edit grammars, a global file model, React or server runtime dependencies |
| `packages/mcp-apps` | Thin adapter over the official MCP Apps SDK, host capability detection, display requests, context, refresh lifecycle and fallback | Product state, authorization decisions, universal editor |
| `packages/server` | MCP transport, registry, tool and resource routing, grant checks, credential exchange, query aggregation, health and limits | User credentials in browser code, duplicated business rules, stored content |
| `packages/testing` | Black-box suites, small host simulator, fixtures and assertions shared by SDK maintainers | Copies of production authorization or conflict logic |
| `apps/workspace` | Optional home panel with permitted products, recent work, search, creation and launch | A replacement for product editors or another login system |
| `plugins/claude`, `plugins/openai` | Host manifests, install instructions, narrowly scoped skills and release checks | Separate implementations of business tools |
| `deploy`, `examples`, `docs` | Pinned deployment definitions, Office, Office + Sites and full-suite examples, upgrade and recovery runbooks | Customer secrets and production data |

Use TypeScript and web-standard interfaces for shared packages. Match the pnpm-based SDK tooling in the new repository. Exercise the packed packages in Office's pinned Bun environment before releasing them. Keep the host adapter usable from React and plain JavaScript. Use released package versions or pinned packed archives, never imports into adjacent source trees.

**Dependency direction.** Products can import contracts, the browser bridge and test fixtures. The Kit server consumes product manifests and endpoints. It never imports editor engines. Agent Access owns its own client contract and does not depend on the Kit server. Product code never imports a sibling product's database or implementation.

## 3. Shared contracts to approve first

### 3.1 Registration and routing

A deployment registers each product instance using an administrator-controlled address and a stable instance identifier. Initially allow one instance of each product per deployment. Include the instance ID in references from day one to avoid ambiguous imports or later collisions.

| Contract | Required data and behavior |
|---|---|
| Product manifest | Contract major and minor, product and instance IDs, product version, capabilities, permitted tool descriptors, UI resource mappings and integration operations. Generate from the product's real action registry. |
| Resource reference | Instance, product, opaque product ID and optional product location. Bind resolution to the authenticated organization. A title, slug or URL is a lookup hint. A reference never grants access. |
| Resource summary | Authorized title, type, canonical reference, last modification time, allowed actions and optional safe preview. Allow the product to withhold details. |
| Open result | Reference, opaque version marker, current location, short text fallback, authorized link and the product's structured view data. Keep view-only data out of model context where supported. |
| History page | Stable change ID, time, permitted actor label, affected location, action, short description if recorded, current version and cursor. Products may restrict fields or offer a partial history. |
| Write result | Success with committed change and version, conflict with safe details and recovery choices, or a specific denial, validation or availability error. Preserve product-native preconditions. |

On startup validate every manifest against a pinned compatible contract. Reject duplicate names, unknown major versions, unregistered destinations and mismatched instance IDs. Additive optional fields are safe for older readers. A failed integration is unavailable and visible to operators. Keep healthy products online. Never register the same resource under a replacement instance without an explicit migration.

**Tool names.** Publish a small common surface such as `kit_home`, `kit_search` and `kit_recent`. For product tools use predictable names such as `office_open`, `office_edit`, `sites_preview_site` and `brain_search`. Generate the mapping once for model tools, app-only tools, editor callbacks, schemas, instructions and skills. Keep existing standalone names. Carry host annotations and app-only visibility through routing.

**Opening a view.** Each product open tool points to its own UI resource. A search result identifies the matching open action. The home panel can show a product chooser, then use a supported host launch mechanism or request the corresponding tool through the conversation. If unavailable, offer a clear open action and link. Prove the flow on each host before promising automatic panel switches. A generic tool cannot be assumed to swap its static UI resource at runtime.

**Tool catalog.** Advertise a deterministic catalog for the installation and requesting authorization. Surface common workflows first, use the product's native detail discovery for less common operations, and preserve distinct read, write and publish annotations. Avoid a generic execute-anything tool. Account for hosts that cache tools or scan them as an administrator. Enforce access on every invocation, regardless of discovery.

### 3.2 Identity and authorization

Agent Access already [limits an agent to one project and one organization](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/docs/connect.md) and [verifies the exact OAuth resource](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/core/src/directory/connections.ts). Keep that protection. Register Kit as an OAuth resource with a stable public endpoint. Register each product service as its own resource.

1. The host discovers Agent Access through Kit's protected resource metadata. The user signs in, chooses an organization and approves the connection. Identify accounts by stable issuer and subject IDs. Never join accounts solely by email.
2. Kit validates the token for its own audience, expiry, user, organization, client connection and approved operations. It derives the organization from the validated connection.
3. Access evaluates organization product policy, group and user entitlements, current membership and the connection's grant. An admin enabling a product does not silently expand a previously limited grant.
4. For a permitted call, Kit authenticates itself to Access and requests a short-lived delegated credential for the registered destination. Bind it to the person, organization, originating connection, target product and permitted operations. No refresh authority for downstream products. Use a maintained OAuth implementation and a documented token exchange profile.
5. The product validates the delegated credential for itself and checks the original live connection through Access. Translate it into the same internal actor used for a direct call. The product checks its local shares, object permissions and any finer rules before returning data or applying the mutation.
6. Recheck authorization for refresh, history, exports, background work and retries. On revocation stop new requests, close streams, clear the displayed protected state and require a fresh authorization when appropriate. Previously delivered content cannot be recalled from a host.

**Grant model proposed for review.** Offer an explicitly described organization-wide grant for current and future enabled products within approved action classes, plus the option to restrict a connection to selected products. Use the broad option only when host policy and explicit consent support it. Default to a fixed product list otherwise. Keep personal Memory opt-in and publish authority separate. A read grant never permits writing. A write grant never permits managing identities or shares. Display who is connected, what they authorized and how to revoke it.

**Revocation policy.** Check the active connection and entitlement on every protected agent call. Check local access again when committing. Revalidate long-lived views at least as often as the existing Access guidance of about ten seconds. Document any independent identity cache lifetime and measure the actual end-to-end delay. Fail closed on an unavailable authorization service. Record the last authorization check for long jobs and check again before a consequential effect. Do not claim instantaneous revocation across an already executing distributed transaction.

**Existing account safeguards.** An organization administrator may restrict a connection even if the user granted broader rights. A product role never expands a connection. Examples below use the same Alice account.

| Effective permissions | Expected result |
|---|---|
| Office editor, Claude read-only, Codex read/write | Both can open the same authorized deck. Only Codex can save agent edits. Claude's panel shows view-only controls. |
| Office enabled, file restricted to another team | Search, history, direct open and a pasted URL reveal nothing about the file. |
| Sites editor, publication withheld | Draft editing works. Publication is denied even from an old panel with a cached button. |
| User leaves Finance during an open session | Access derived from Finance membership expires. Other independently held rights remain. |
| Memory installed, user has never enabled it | No personal facts, counts or tool results appear in either host. |

### 3.3 History, recents and privacy

- Product history remains authoritative. Opening a resource gives the current authorized version and a short recent summary. Fetch older changes, comments or diffs on demand with a bounded cursor. A user who cannot see a field cannot infer it from a former value, revision description, count or search snippet.
- Keep a small per-person and organization recent list of references and timestamps if existing product activity cannot provide last-opened order. Keep it in the smallest durable Kit store needed for recents. No titles, copies of files, prompts or transcripts. Reauthorize each reference with its product before display. Distinguish recently opened from recently edited.
- Fan out only to entitled products with deadlines and bounded concurrency. Merge authorized results deterministically. Indicate partial results if a permitted product is down. Never reveal the existence of a forbidden product or item through error text.
- Scope selection to the active panel and conversation. Send a location and a minimal description where supported. Clear on file switch, close or revocation. Require a fresh authorized read before writing. Do not leak a selection between sessions.
- Use the person and originating connection for audit. Where the host cannot prove whether the person or model invoked a tool, show “via Claude” or “via Codex” without claiming who typed it. Do not invent an explanation for a change.
- Keep personal Memory out of general workspace search and activity by default. Do not ingest conversations, document histories or Brain responses into Memory automatically.

### 3.4 Editing and conflict guarantees

Each SDK owns one authoritative edit path shared by its app, HTTP API, standalone MCP and Kit integration. The gateway transports the product's native version and read dependencies unchanged. It never resolves a conflict by blindly retrying against a newer revision.

| Situation | Required outcome |
|---|---|
| Independent edits | Preserve both when the product can prove independence, including inputs the edit relied on. Otherwise return a recoverable conflict. |
| Same value or object edited twice | Present the authorized current state and proposed change. Re-read, compare, and resolve explicitly when intent is ambiguous. Preserve unsaved input. |
| Object moved, deleted or permissions changed | Resolve stable IDs, never silently edit the object now at the old position. On denial reveal no protected conflict details. |
| Lost response or duplicate delivery | A stable mutation ID scoped to actor and operation yields one effect. Same ID with different input fails. Persist the receipt alongside the change. Recheck rights before returning a previous result. |
| Batch fails | No partial local changes or misleading history. Publish side effects only after commit with a durable deduplication key. |
| Another user edits after me | Undo my change only when safe. Never restore an old whole file over newer work as an implicit undo. |
| One operation spans products | Each product commits separately. Report completed and failed steps, link results and retry only incomplete steps with the same operation IDs. No distributed transaction promise. |

A safe automatic retry reuses the original operation ID and unchanged payload. A conflict resolution is a new operation based on a fresh read. For legacy APIs, preserve intentionally unconditional operations only when explicitly named, authorized and documented. New interactive editing paths must carry preconditions by default. Treat access changes, publication, external sending and destructive operations separately from ordinary edits.

## 4. New repository work packages

Complete these in the delivery order in section 7. IDs identify independently reviewable work. Names and folder paths in this section are proposals.

### K1 · Contracts and fixtures

1. Establish a private development workspace, package exports, reproducible builds and checks. Publish nothing externally during the pilot. Add one read-only example module and one revision-aware writable fixture.
2. Define the schemas from section 3, including capability flags for history, selection, undo, change feeds and file access. Make unsupported capabilities explicit. Use opaque cursors and version markers.
3. Define a versioned manifest endpoint for trusted product discovery. Generate its tool mappings from product declarations at build time. Compare them against real `tools/list` and UI resources under representative roles. Discovery must never require a permanent administrator token.
4. Test a current server against an older compatible manifest and the reverse. Reject an incompatible major, duplicate IDs and invalid mappings with actionable diagnostics. Test the built packages under Node, Bun and the supported browser environment.

**Exit.** A new SDK can integrate using the public package and fixtures without checking out any other SDK.

### K2 · MCP server and product routing

1. Implement streamable HTTP at `/mcp`, discovery metadata, request parsing, authentication, bounded responses, cancellation and redacted operational logs. Keep per-request identity separate from transport sessions.
2. Load only configured products from trusted deployment configuration. Keep a versioned routing table per configuration revision. Verify product health and protocol compatibility independently. Never accept destinations from tool arguments or model output.
3. Implement tool list and call, resource list and read, UI metadata and app-only tools. Forward private result metadata without turning it into model-visible text. Preserve native conflicts, review requests, safe links and retry identifiers.
4. Validate product-prefixed tool names inside embedded callbacks. Use stable versioned UI resource URIs and serve the matching immutable asset for an already open tab through supported upgrades. Do not rewrite arbitrary HTML on the server.
5. Add per-user and organization limits, downstream deadlines and per-product concurrency bounds. Propagate cancellations safely. Never replay an uncertain mutation without a product receipt.
6. Emit structured metrics for resource latency, authorization failure, conflict rate, duplicate suppression and panel load failure. Exclude document text, tokens, raw results and user prompts.

**Exit.** Two fixture products with identically named native tools work through one endpoint. Each panel calls only its intended operation. One product can fail without blocking the other.

### K3 · Shared MCP Apps bridge

1. Use Office's [existing session](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/packages/react/src/in-chat/session/chat-session.ts) and Sites' preview view (`agent-sites-sdk/packages/core/src/mcp/preview/view.ts`) as the two consumers. Extract protocol behavior only after recording existing observable behavior.
2. Centralize initialization, validated message handling, tool calls, result delivery, host capability changes, theme, dimensions, selection context, links, cancellation and teardown. Preserve text-only use. Keep editors usable when a capability is absent.
3. Use standard MCP Apps fields first. Add the OpenAI conversation entry point and display preferences in the OpenAI adapter. Add Claude's preferred display mode on the UI resource. Use inline and fullscreen as negotiated, adapt to measured space and respect a user's decision to close a panel.
4. For a manual launch with no arguments open a picker. For model-driven open use the resolved resource reference. Keep the resource's identity in the underlying product. Recover after a panel remount or host reload without relying on iframe storage.
5. Refresh by revision while visible. Use product notifications only where supported. Provide bounded polling with backoff, stop when hidden and catch up on resume. Cancel late responses after switching files. Keep a dirty local draft until resolved or access is lost.
6. Bundle UI assets with explicit content security policy. Never inject credentials into UI HTML or links. Treat untrusted product content as data. Keep host-privileged actions behind server authorization even for app-only tools.

**Exit.** The same bridge runs in Office's React panel and Sites' plain browser view. Simulated hosts cover denied capabilities, duplicate messages, disposal, timeouts, disappearing panels and slow replies. The real desktop checks remain separate.

### K4 · Workspace, search and history

1. Build one home resource with recent work, search, shared items where supported, create actions, account and organization. Show only permitted entries. Include useful empty, loading, partial and disconnected states.
2. Add signed-in product search and reference resolution. Resolve exact links first, then authorized name matches. Ask the user to choose between duplicates. Never infer a destination from an untrusted URL.
3. Implement cursor-based history and optional change descriptions. Keep file contents in their originating service. Return the latest permitted changes to a fresh conversation without using the previous chat.
4. Add a privacy-preserving recents store only if required by the first two integrations. Deduplicate by stable resource ID, enforce retention and clear on account removal. Avoid a centralized content index until measurements justify it.
5. Test keyboard access, focus recovery, reduced motion, dark mode, zoom, narrow panels, resizing, long names and stale selections. Test partial results with a deliberately unavailable product.

**Exit.** A user can resume a renamed file, distinguish two files with the same title and see no traces of a revoked item. A fresh conversation succeeds with Memory and Brain disabled.

### K5 · Packaging and deployment

1. Generate Claude and OpenAI plugin packages from the same enabled product definitions. Include one remote Kit server per combined package. Keep standalone SDK plugin installation paths working. Document how to avoid duplicate registrations.
2. Write skills for finding existing work, choosing the right product, reading history, handling conflicts, reopening a panel, checking publication and reporting partial completion. Reuse product-authored guidance without duplicating tool schemas.
3. Provide Docker Compose examples for Office, Office + Sites and the full suite. Pin images and package revisions. Include TLS termination guidance, persistent storage, backup, restore, secret rotation, health checks and an explicit configuration validation command.
4. Add a deployment report listing installed and enabled products, versions, required migrations, host catalog changes and access-policy changes. A dry run must be read-only. An invalid addition must leave the last working configuration available.
5. Test direct custom connector installation before public distribution. Prepare separate directory submissions, privacy disclosures, demonstration accounts and host-specific review evidence. Public submission is a later approval decision.

**Exit.** A clean installation can be reproduced from the guide with no local sibling checkout. Adding and removing Sites preserves the Office identity, data and URL.

## 5. Existing repository work packages

### A · Agent Access SDK

**Start here.** [Client contract](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/client/src/contracts.ts), [agent client](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/client/src/agents.ts), [project registration](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/core/src/directory/projects.ts), [connections](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/core/src/directory/connections.ts), [schema](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/core/src/db/schema.ts) and [organization portal](https://github.com/levanify/agent-access-sdk/tree/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/packages/core/src/portal).

- **A1 — Entitlements.** Add an append-only migration for organization product enablement, group and person grants, grant limits per connection and the allowed relationship between a Kit deployment and its registered product projects. Enforce unique stable IDs and one Office product key. Default new products to disabled. Preserve existing standalone project grants exactly.
- **A2 — Consent.** Extend the portal with group assignment, product access, read/write controls, a separate publish permission and connection management. Show the original app, selected organization and requested reach in consent. Explain whether future products are included. Preserve the current one-organization-per-connection behavior. Show the effect before switching organizations.
- **A3 — Delegation.** Add authenticated exchange and validation through the Access core and client. Verify both the Kit project and original connection. Permit only approved targets and the intersection of original and current rights. Reject escalation, wrong audience, wrong organization, replay after revocation and a delegated token used to request another delegation. Keep ordinary project API keys and direct OAuth flows separate.
- **A4 — Lifecycle.** Revoke on connection removal, user departure, organization suspension or entitlement loss. Reevaluate policy changes on active requests. Include a policy revision in cached discovery keys. Prevent refresh from restoring rights. Apply the organization's existing logging and usage rules without charging both Kit and the product.
- **A5 — Migration and proof.** Add a preview of old-to-new grants, an audit trail and an idempotent migration. Update the notes example to demonstrate two products and two applications. Extend HTTP and database conformance coverage for issuer mismatch, missing membership, removed groups, downgraded rights, stale tokens and direct-client compatibility.

**Exit.** Revoking Claude immediately prevents its next authorized call while Codex continues under its own grant. Removing the person's entitlement blocks both. Enabling Office grants no access to a private file. A user belonging to two organizations cannot cross from one to the other via an item ID.

### O · Agent Office SDK

**Start here.** [Built-in file types](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/packages/server/src/deploy/joined-types.ts), [agent identity](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/packages/server/src/access/visitors.ts), [MCP server](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/packages/server/src/mcp/mcp-door.ts), [editor callbacks](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/packages/react/src/in-chat/session/file-calls.ts) and [chat verification](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/docs/coverage/chat-beta.md).

- **O1 — One integration.** Register a single `office` manifest and Access product. Advertise the existing spreadsheet, document and deck capabilities together. Keep the joined engine registration and independent rendering implementations. Remove format-level rollout proposals from examples, consent, deployment UI and pricing assumptions.
- **O2 — Authorization.** Accept a delegated Office credential through the existing people and visitor paths. Preserve organization selection, read-only connections, per-file roles, protected ranges, draft visibility, sharing and review rules. Confirm direct HTTP, direct MCP, embedded and browser entry points use the same policy.
- **O3 — Tools.** Generate prefixed names from the existing action list. Map `search`, `fetch`, `open`, `create`, `edit`, undo and review actions without duplicating the engine's schemas. Supply the same mappings to editor callbacks that currently call short names. Preserve native request, seen, revision, generation and change ID values.
- **O4 — Panels.** Move only protocol plumbing to K3. Keep selection, navigation, editing, undo, review and conflict UI in Office. Support a selected formula or range, a selected paragraph and a selected slide or object. Test a manual change and an agent change in each format. Show a clear route to the full editor for unsupported operations.
- **O5 — History.** Adapt existing history, comments, draft and change records to permission-filtered summaries. Resolve stable locations when structural edits move content. Show deleted targets honestly. Verify linked resources independently before showing a title, preview or value.
- **O6 — Collaboration.** Exercise simultaneous edits to dependent cells, the same paragraph, moved slides and separate objects. Preserve existing stale-read detection and human review requirements. Retry lost replies using the original change ID. Confirm undo preserves a colleague's later work.
- **O7 — Evidence.** Extend the existing beside-chat host and capability tests, including a three-format installation case. Record the standalone and connected workflows separately. Respect the ongoing Office verification schedule, capability markers and release gates.

**Exit.** An authorized editor with one Office grant creates, searches, opens, edits and resumes all three formats without a second product login. A viewer cannot write through any UI, tool or direct endpoint. Existing standalone MCP names and supported file behavior still work.

### S · Agent Sites SDK

**Start here.** Access adapter (`agent-sites-sdk/packages/core/src/auth/access.ts`), [file tools](https://github.com/levanify/agent-sites-sdk/blob/16a4e810db7bf9b416287e1f5cdcd12c7f495ace/packages/core/src/mcp/tools/files.ts), [record writes](https://github.com/levanify/agent-sites-sdk/blob/16a4e810db7bf9b416287e1f5cdcd12c7f495ace/packages/core/src/data/write.ts), preview resource (`agent-sites-sdk/packages/core/src/mcp/tools/preview.ts`) and [current evidence](https://github.com/levanify/agent-sites-sdk/blob/16a4e810db7bf9b416287e1f5cdcd12c7f495ace/docs/status.md). The inspected preview and Access work includes local changes. Reconcile with its owner and pin the revision before integrating.

- **S1 — Identity and routing.** Reuse the existing Access adapter. Register Sites as one product. Keep draft access, data rules, private sites, live publication and approved domains under Sites' authority. Launch by stable site ID, slug or authorized URL. Map the preview's app-only data calls as well as model tools.
- **S2 — History.** Return file versions, author, message and draft versus live state. Keep data revisions and activity separate. Never imply rolling back a file version also rolls back live collection records.
- **S3 — Preview.** Keep the existing isolated renderer and no host credentials in generated code. Add a follow-latest-draft mode and a visibly pinned historical mode. Preserve the page on refresh. Offer authorized file edits through trusted outer controls or chat, with an explicit draft/live indicator. The generated page cannot call arbitrary tools or publish itself.
- **S4 — Host limits.** The current preview loader (`agent-sites-sdk/packages/core/src/mcp/tools/preview.ts`) budgets 3 MiB across files. Measure actual serialized results against both hosts. Add bounded file or asset chunks, integrity checks at assembly and a clear incomplete-preview state. Test external asset restrictions, nested-frame denial and script restrictions. Fall back to a safe rendered preview or an authorized link.
- **S5 — Conflict defaults.** Keep file commits conditional on the base version. Add automatic reapplication for demonstrably unrelated file changes only when dependencies are safe. For overlapping changes show a diff and obtain a fresh decision. Require observed record revisions for ordinary update, replace and delete flows. Address unguarded upserts explicitly. Inventory existing callers before changing public contracts. Add durable retry receipts for mutating tools, including ambiguous create and publish responses.
- **S6 — Publish.** Require distinct publish permission and an explicit target version. If another draft arrived after review, show the difference and avoid publishing unrelated changes. Previously granted read or edit access alone must never authorize publish.

**Exit.** Claude creates a private draft, Codex changes it and Claude sees that draft update. Its public address and existing data are preserved. An unrelated editor cannot publish it. Test a large site, a historical preview, a stale data update and a blocked iframe in addition to the happy path.

### T · Agent Tables SDK

**Start here.** [MCP](https://github.com/levanify/agent-tables-sdk/blob/1a00e62bd4ad7c1c87bcafde66ebdea561c1c052/packages/server/src/mcp.ts), [base permissions and changes](https://github.com/levanify/agent-tables-sdk/blob/1a00e62bd4ad7c1c87bcafde66ebdea561c1c052/packages/server/src/bases.ts), [actions](https://github.com/levanify/agent-tables-sdk/blob/1a00e62bd4ad7c1c87bcafde66ebdea561c1c052/packages/server/src/actions.ts), [editor interface](https://github.com/levanify/agent-tables-sdk/blob/1a00e62bd4ad7c1c87bcafde66ebdea561c1c052/packages/react/src/host.ts) and [live client](https://github.com/levanify/agent-tables-sdk/blob/1a00e62bd4ad7c1c87bcafde66ebdea561c1c052/packages/react/src/live-base.ts).

- **T1 — Accounts.** Add optional Access integration for people and agents. Map immutable subjects to local people, organizations and existing bases through a reviewed migration. Keep local keys working in standalone mode. Add migrations in `packages/server/src/store.ts`. No implicit claim of existing records by email.
- **T2 — Discovery.** Register base, view and record locations. Return only permitted tables, fields, counts, records, history, attachments and related labels. Retain the existing limits on historical visibility, shared views, forms, workflows and outbound connections.
- **T3 — Panel.** Adapt `BaseHost` to use the bridge with paged reads and revision refresh. Reuse the shipped editor. First support locating a base, switching a view, selecting and editing a record, filtering, reviewing a conflict and undoing. Preserve the read-only state and localization.
- **T4 — Correctness.** Validate stable change IDs across retries, double submissions and restarts. Cover independent records, the same field, a changed field type, deleted linked records and bulk edits. Verify a repeated command cannot send duplicate workflow effects. Pause and surface uncertain delivery if an external provider lacks deduplication.

**Exit.** A restricted user cannot recover a hidden column through recents, filtering, formulas, history, export or agent context. Concurrent edits remain correct after disconnection and reconnection.

### W · Agent Whiteboard SDK

**Start here.** [MCP](https://github.com/levanify/agent-whiteboard-sdk/blob/e062cab786613a4447b86f75eb47fdcb19e4d091/packages/server/src/mcp.ts), [board changes](https://github.com/levanify/agent-whiteboard-sdk/blob/e062cab786613a4447b86f75eb47fdcb19e4d091/packages/server/src/boards.ts), [history and actions](https://github.com/levanify/agent-whiteboard-sdk/blob/e062cab786613a4447b86f75eb47fdcb19e4d091/packages/server/src/actions.ts), [live editor](https://github.com/levanify/agent-whiteboard-sdk/blob/e062cab786613a4447b86f75eb47fdcb19e4d091/packages/react/src/live-board.ts) and [private notes](https://github.com/levanify/agent-whiteboard-sdk/blob/e062cab786613a4447b86f75eb47fdcb19e4d091/packages/server/src/private-notes.ts).

- **W1 — Accounts.** Add the same optional Access identity path as Tables, retaining local checks in boards and people. Reconcile existing owners and groups. Preserve independent board membership and presentation rules.
- **W2 — Panel.** Adapt the existing file host to the bridge. Reuse board rendering, font loading and pure edits. Support frame navigation, pan, zoom, selection, moving a shape, changing text, undo and conflict review. Test keyboard shortcuts, focus, pointer capture and canvas resizing within the panel.
- **W3 — Collaboration.** Transmit stable shape and frame IDs. Keep presence and selections ephemeral. Reconcile pending local edits against authorized revisions after reconnect. Test simultaneous moves, parent deletion, grouping, connectors and undo after another person's edit. Never replay a queued edit after permission loss.
- **W4 — Privacy.** Verify private meeting notes, unrevealed votes, presenter-only state, images and history cannot escape through previews, search, exports, selection context or unrelated panels. Keep privileged reveal operations explicit.

**Exit.** Two people using different hosts can move independent objects concurrently, resolve overlapping edits and see the same saved board without exposing private meeting content.

### B · Agent Brain SDK

**Start here.** [Key authentication](https://github.com/levanify/agent-brain-sdk/blob/0e9e12952a0acf4598c1f6fb36fe4f1b80264471/src/server/http.ts), [MCP tools](https://github.com/levanify/agent-brain-sdk/blob/0e9e12952a0acf4598c1f6fb36fe4f1b80264471/src/server/mcp.ts), membership (`agent-brain-sdk/src/core/accounts.ts`), [member operations](https://github.com/levanify/agent-brain-sdk/blob/0e9e12952a0acf4598c1f6fb36fe4f1b80264471/src/core/brain.ts) and [corrections](https://github.com/levanify/agent-brain-sdk/blob/0e9e12952a0acf4598c1f6fb36fe4f1b80264471/src/core/correct.ts).

- **B1 — Identity.** Add optional Access sign-in and delegated credentials per member. Preserve keys for standalone deployments. Bind a request to the correct organization, brain and member. A connection cannot use a shared administrator key or inherit access to every brain. Migrate account links in an additive schema step.
- **B2 — Read interface.** Build a small plain-JavaScript MCP App around search, open and related results. Navigate from an answer to its source passage, evidence and relationships. Paginate large graphs and documents. Show what changed since a source was replaced. Keep source text untrusted and distinct from tool instructions.
- **B3 — Writes and review.** Preserve editor and owner distinctions for feeding, correcting, confirming and erasing. Deduplicate retried feeds. For concurrent corrections, compare the observed claim state, record competing evidence or request review and preserve provenance. Prevent a lower-trust edit overriding an owner's confirmation.
- **B4 — Retention.** Reapply access checks to citations, snippets, graph edges, counts and old references. Remove erased source material from derivative views and recents. Ensure history returns only information the user is still entitled to see.

**Exit.** Two clients retrieve the same authorized source and see a correction with its provenance. A different organization's agent cannot infer the source exists. No raw mailbox credentials or transcript synchronization are needed.

### M · Agent Memory SDK

**Start here.** [Token boundaries](https://github.com/levanify/agent-memory-sdk/blob/caf433644cc16b32fee19db61f62c47ec9d1fb03/src/server/http.ts), [MCP](https://github.com/levanify/agent-memory-sdk/blob/caf433644cc16b32fee19db61f62c47ec9d1fb03/src/server/mcp.ts), [memory writes](https://github.com/levanify/agent-memory-sdk/blob/caf433644cc16b32fee19db61f62c47ec9d1fb03/src/core/engine.ts), [visibility](https://github.com/levanify/agent-memory-sdk/blob/caf433644cc16b32fee19db61f62c47ec9d1fb03/src/core/access.ts) and [behavioral promises](https://github.com/levanify/agent-memory-sdk/blob/caf433644cc16b32fee19db61f62c47ec9d1fb03/tests/promises.test.ts).

- **M1 — Opt-in identity.** Preserve existing local OAuth and hook installations. Add a delegated MCP-only path tied to the correct person, connection, permitted spaces and organization context. A Kit credential cannot become a dashboard cookie or administrative API key. Require explicit linking before connecting existing personal data.
- **M2 — Personal panel.** Show permitted recalled facts, source and trust where allowed, and actions to remember, dispute or forget. Keep owner-only confirmation and protected deletion in a trusted human flow. Show a direct route for decisions the connector cannot make. Keep private facts out of general search, shared history and activity.
- **M3 — Privacy and concurrency.** Every new read must use `visible()` and `Memory.shown()` and appear in the promises tests. Verify replacements against current fact state, deduplicate retries, preserve user-confirmed facts and prevent stale requests from resurrecting forgotten content. Ensure erasure reaches derived material and pending work.
- **M4 — No implicit ingestion.** Installing the suite does not record host conversations. Existing user-configured hooks remain independent. Revoke the correct host's connection without disconnecting others or erasing the person's underlying data.

**Exit.** A personal preference can be explicitly saved in one host and recalled in another authorized host. Switching person or organization, muting a space, denying Memory consent or revoking a connection blocks access. Office continuity works with Memory completely absent.

### H · Agent Harness SDK

**Start here.** [Connection contract](https://github.com/levanify/agent-harness-sdk/blob/fc97081cf0f673383cb828851555a96fa0aa1c11/packages/core/src/contracts.ts), [owner-scoped vault](https://github.com/levanify/agent-harness-sdk/blob/fc97081cf0f673383cb828851555a96fa0aa1c11/packages/server/src/vault.ts), [server](https://github.com/levanify/agent-harness-sdk/blob/fc97081cf0f673383cb828851555a96fa0aa1c11/packages/server/src/server.ts) and [Workbench](https://github.com/levanify/agent-harness-sdk/blob/fc97081cf0f673383cb828851555a96fa0aa1c11/examples/workbench/README.md).

- **H1 — Use the same endpoint.** Add Kit as a normal connection through the existing owner-specific path. Preserve the ability to connect directly to individual SDKs. Prevent duplicate enabled routes for the same installation in the example. Keep tool approvals and conversation-level connection restrictions.
- **H2 — Credential lifetime.** First test token refresh and revocation through the current server and vault. If needed, add a server-side credential provider at the existing connection boundary. Never expose the underlying headers to model programs, logs, conversation events or the editor. Retain the encrypted storage boundary.
- **H3 — Optional example.** Update Workbench to demonstrate Office first and then Sites through one Kit connection. Reuse product views and selected-resource context where supported. Keep the example's local assumptions explicit. Do not treat its trusted, single-person setup as a production default.
- **H4 — Regression.** Run the existing adapter conformance scenarios with a scripted model, the real sibling services in isolation and a deliberate disconnect. Change harness adapters only if a failing integration test demonstrates a gap.

**Exit.** The example switches providers and resumes the same resource. Native Claude and Codex still work with Harness stopped. Hosting a complete new chat application is outside this project.

## 6. Installation, migration and recovery

### Fresh customer

| Step | Operator action | Expected user experience |
|---|---|---|
| 1. Office | Deploy Access, Kit and Office. Register stable public URLs, issuer and project relationships. Grant a pilot group Office. | One connection in each host enables spreadsheets, documents and slide decks together. |
| 2. Sites | Add the Sites service, configure the isolated sites domain and register it with Access. Validate capability and OAuth discovery. Enable for a pilot group. | The same endpoint can open sites after discovery and any required consent. Other users retain Office unchanged. |
| 3. Expand | Add each remaining product independently. Run its migration, permission and panel tests before granting group access. | New products appear only for permitted users. Order after the reference pilot is flexible. |
| 4. Disable | Deny new operations, stop affected streams and jobs, remove discovery and refresh the host catalog. Retain the product database and files. | Old links stop working without leaking contents. Other products keep working. |
| 5. Restore | Re-enable the same product instance and revalidate grants. Restore only deliberately approved permissions. | Existing IDs and history still resolve. A disabled product does not reappear under a new identity. |

### Existing customers

1. Inventory versions, issuers, namespaces, tenant IDs, old keys, per-user connections, existing links, storage and backup coverage. Record a known-good snapshot and rehearse restore on a copy.
2. Map local identities to verified Access subjects, then memberships and owners. Produce a read-only report of ambiguous accounts, orphaned resources, changed effective permissions and any missing owners. Keep uncertain mappings blocked. Resolve with evidence of account ownership or administrator review.
3. Introduce additive storage changes. Run migration twice on a copy and compare counts, IDs, owner sets, permissions and representative history. Preserve original IDs and links. Avoid moving file contents or creating shadow copies.
4. Compare effective permissions on both paths using synthetic or approved identities. Resolve unexpected grants and denials. Verify guest access and protected items. Enforce product policy on direct routes as well as Kit for integrated deployments. Block bypass through obsolete keys.
5. Pilot read-only first, then controlled edits. Connect to the new Kit URL once where the old endpoint differs. Keep old sessions only where they enforce the approved policy. Retire old registrations deliberately, with a revocation report.
6. For rollback, withdraw the affected entitlement, stop writes, retain completed changes and deploy the last compatible binaries. Keep additive data and current permission removals. Restore a database only after reconciling newer edits, erasures and revoked grants. Never use rollback to reopen revoked access.

### Example deployment configuration

Illustrative operator input for the second rollout. Product endpoints are trusted configuration. Credentials are referenced through deployment secrets and do not appear in this file.

```yaml
publicOrigin: https://kit.company.example
accessIssuer: https://access.company.example
products:
  office:
    instance: office-main
    endpoint: https://office.internal.example/mcp
  sites:
    instance: sites-main
    endpoint: https://sites.internal.example/mcp
```

Omitting Sites yields the complete Office-only rollout. Registering Sites makes it available for assignment. Neither action changes which files a user may open. Deleting configuration never deletes data.

## 7. Implementation sequence and review gates

These are work packages for later execution. No code work begins before plan approval. Each package should be small enough to verify in isolation. Split contract tests, product changes and release evidence where repository rules require it. Use the existing checkout of each repository and preserve unrelated work.

| Order | Work | Prerequisite | Evidence to advance |
|---|---|---|---|
| 0 | Establish baselines and host feasibility | Plan approval | Pin source revisions, reconcile local Sites work, record supported host versions and permissions. Prove one minimal authenticated panel and a tool callback in both desktop applications using disposable data. |
| 1 | K1 contracts, A1 policy data and K3 host fixtures | 0 | Compatible packed packages across runtimes. Approved Office-only permission matrix. No new source dependency between product engines. |
| 2 | A2–A5, K2 with fixture services | 1 | One authorization, two separate client grants, delegated calls, wrong-audience denial, revocation and product isolation across two test organizations. |
| 3 | K3, O1–O4, minimal K4 home and K5 Office installation | 2 | A user connects once per host and creates, opens and manually edits all three Office formats. Verify UI callbacks use the correct names. |
| 4 | O5–O7, K4 history and first desktop pilot | 3 | Fresh-chat handoff, protected views, concurrent editing, lost response, restart and permission loss all pass. **Office pilot gate.** |
| 5 | S1–S6, second product, K4 aggregation | 4 | Add Sites to the live pilot without moving Office. Verify old resources, partial outage, disabled product, re-enable, consent and discovery. **Incremental rollout gate.** |
| 6 | T1–T4 and W1–W4 | 5 | Table and board editors each pass their own authorization, concurrency, history and host tests. Independently releasable. |
| 7 | B1–B4 and M1–M4 | 5 | Brain provenance and Memory privacy suites pass separately. Either product can ship alone. No dependency on phase 6. |
| 8 | H1–H4 | 5 | Workbench demonstration and no regression to existing direct connections. Optional for native desktop distribution. |
| 9 | K5 packaging, operational rehearsal and release evidence | Relevant product gates | Rebuild from clean artifacts, test upgrade and rollback, publish a precise support matrix and prepare submission materials. |

**Recommended review points.** Review the public contracts and consent screen before multiple SDKs adopt them. Review a recorded Office handoff before expanding to other products. Review an Office-to-Sites installation upgrade before repeating the pattern. Do not wait for every SDK to be ready to ship the first independently usable product.

**Sizing.** Scope the first implementation commitment through gate 4. Use measured host behavior, the actual Access changes and the first integration's effort to estimate later work. Tables and Whiteboard carry significant identity and embedded-editor work. Sites carries the highest host sandbox uncertainty. Brain and Memory require separate privacy validation. External review time is outside engineering estimates.

## 8. Verification plan

### Real-host acceptance scenarios

Use isolated accounts, synthetic documents and two organizations. Record host version, operating system, workspace policy, installation method, enabled products, permanent IDs, before and after revisions and the observed result. Do not retain real customer content or authentication material.

| ID | Scenario and pass condition |
|---|---|
| E01 | Connect Claude Desktop once. Create a workbook, document and deck. Open and edit each beside chat. No further product login. |
| E02 | In a new Codex desktop conversation, find each item, inspect the latest history, make a change and reopen in Claude. Match the original ID and persisted values. Repeat Codex → Claude → Codex. |
| E03 | Repeat the core open and edit workflow in ChatGPT desktop outside Codex. Verify normal Chat and Work where offered. Record each supported host surface separately. |
| E04 | Select a range, paragraph, slide, table row or board shape. Ask the agent to change the selection. Switch resources before a delayed reply arrives. No wrong-target edit. |
| E05 | Two editors change independent targets simultaneously, then the same target. Preserve independent changes. Show the conflict, resolve it and undo safely. Include a formula that relied on a changed input. |
| E06 | Drop a successful response and resubmit. Restart the product, repeat the submission and inspect history. Exactly one effect. A different payload with the prior ID fails. |
| E07 | Downgrade an editor to viewer with a panel open. Revoke one host, then the entire user's membership. Measure how long each channel takes to stop and check every direct path. |
| E08 | Try a copied link, old UI tab, old cursor, repeated resource ID and cached tool name from a different organization. No data, title, count, diff or thumbnail escapes. |
| E09 | Enable Sites during an Office-only installation. Exercise broad and restricted grants, a host with stale discovery and a user with no Sites access. Keep the same Kit URL and Office IDs. |
| E10 | Edit a draft from both hosts, inspect its data separately, reject stale changes, publish one reviewed version and reopen a historical version. No surprise publication or rollback of data. |
| E11 | Make one product unavailable, then Access unavailable. Healthy products survive the first outage. Unauthorized reads and writes fail closed during the second. No duplicate work after recovery. |
| E12 | Run a host without app UI, with blocked nested frames and with no selection API. Verify tools and fallback links separately. Do not classify a link-only result as side-by-side support. |
| E13 | Restrict a Tables field, conceal a board note, erase a Brain source and forget a personal fact. Search, recents, history and context honor each restriction. |
| E14 | Upgrade one product with an older Kit server, roll back the binary, disable and re-enable it. Verify contract compatibility, original IDs, current grants, erasures and complete committed changes. |
| E15 | Run Office alone, each other SDK standalone, Kit with only one non-Office product and the full suite. Stop Harness, Memory and Brain during an Office handoff. All permitted Office workflows continue. |

**Evidence levels.** Track automated product checks, synthetic-host checks, real Claude Desktop, real ChatGPT desktop and real Codex desktop separately. Mark unavailable account features as unverified. A pass for a local simulator, CLI or another host cannot substitute for the named application. Record both model-driven tool use and manual panel actions.

### Repository checks for the implementation phase

| Repository | Required checks and added evidence |
|---|---|
| Agent Kit | Type checks, lint, unit and integration suites, packed-library consumer tests, host simulation, deployment upgrades and the applicable E01–E15 cases. |
| Access | `pnpm check`, database conformance, `pnpm --filter @agent-access/node test:containers`, OAuth flow and privilege tests, migration and revocation replay. |
| Office | Follow [current Office instructions](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/AGENTS.md). Use the pinned Bun release, focused repository-runner cases, affected strict type checks, lint, format and capability evidence. Observe the current hold on full runs until its integration condition is met. Full gates remain required for release. |
| Sites | `pnpm check`, Node and Cloudflare runtime conformance, migration, access and preview tests. Verify real host rendering separately from simulated CSP. |
| Tables | `pnpm check`, permission, field, historical visibility, workflow and browser cases. Run the repository's words workflow for changed user text. |
| Whiteboard | `pnpm check`, pure edit and undo cases, private notes, multi-user board and embedded pointer/keyboard cases. |
| Brain | `pnpm typecheck && pnpm lint && pnpm test`, isolated embedded and real Postgres tests. Measure changed queries and use the repository evaluation protocol when tools or search change. Identify any paid live evaluation before running it. |
| Memory | `pnpm run check`, promises, OAuth, migration and erasure tests with isolated `HOME` and `AGENT_MEMORY_HOME`. Benchmark search only if retrieval changes. |
| Harness | `pnpm check`, `pnpm test:sandbox`, real sibling integration and scripted model tests. Do not access a user's keychain as a routine test dependency. |

### Performance and operations

Measure the direct SDK first, then the identical operation through Kit using the same data, machine and user permissions. Separate host model latency from server and panel latency. Capture cold and warm time to first useful view, p50 and p95 open/edit/search time, authorization overhead, response bytes, idle refresh traffic, memory use, rejected writes and recovery after an outage.

Exercise large workbooks, long documents, media-heavy decks, multi-file sites, large bases, dense boards and long source lists. Increase concurrent editors on one item separately from many independent items. Identify the limiting component before setting release budgets. Retain a reproducible dataset and regression baseline. Verify hidden tabs stop polling and that adding an idle product does not add a network call to every Office edit.

## 9. Risks and decisions for review

| Risk or decision | Recommendation |
|---|---|
| Single login versus silently expanding permissions | Make access per host and organization, allow clearly consented future-product coverage, keep a restricted option and separate sensitive rights. |
| Too much shared code | Extract only behavior demonstrated by Office and Sites. Keep one suite protocol, product-specific editors and product-native conflict rules. |
| Side panels differ across hosts | Test actual installations before building the remaining panels. Keep fallback behavior useful and report unsupported surfaces explicitly. |
| Existing SDKs have independent accounts | Reconcile IDs and permissions before cutover. Never guess that matching names or email addresses establish identity. |
| A plugin becomes a route around permissions | Recheck authorization inside each SDK, including every direct path, history and active stream. Maintain a product-level denial test suite. |
| Customer wants all capabilities from a single public plugin | Use one connected endpoint. Support configured customer URLs through private/custom installation first. Directory template eligibility and approvals require separate verification. |
| Future demand for scale | Keep the request router stateless, isolate each product and measure before adding a search cluster, message broker or shared content store. |

**Proposed approval scope.** Accept the overall direction and review the first implementation milestone as a complete Office pilot. Adding Sites is the proof that the architecture scales to a second product. Keep PDF's existing status, personal Memory opt-in and Harness optional. No product split, transcript sync, repository restructuring of the existing SDKs, deployment or marketplace publishing is implied by reviewing this document.

## 10. Evidence and baseline

The following is a planning snapshot of the working directories. Links point to available GitHub sources, which may differ from this snapshot. Paths shown as plain text refer to files in the planning workspace. Recheck the exact revision and outstanding changes before implementation. A path in this plan identifies an existing integration point, not a claim that the proposed behavior already passes.

| Repository | Inspected HEAD | Existing basis |
|---|---|---|
| [Access](https://github.com/levanify/agent-access-sdk/blob/4d4732f8828bd7c703eb59bd22f9da88ac7f7be4/docs/design.md) | `46b5fa7` | Project-bound agent grants, organization identity and product-owned resource shares |
| [Office](https://github.com/levanify/agent-office-sdk/blob/a1cc92d8343b31cc7ddd412ec2088659e94aaaf1/docs/guide/agents.md) | `a1cc92d83` | Three core formats, protected edits, MCP App and local host evidence |
| [Sites](https://github.com/levanify/agent-sites-sdk/blob/16a4e810db7bf9b416287e1f5cdcd12c7f495ace/docs/status.md) | `f6f8304` + local changes | Draft and publication history, optional Access integration and preview under development |
| [Tables](https://github.com/levanify/agent-tables-sdk/blob/1a00e62bd4ad7c1c87bcafde66ebdea561c1c052/README.md) | `fe9e2e1` | Key-based MCP, field visibility and revision-aware edits |
| [Whiteboard](https://github.com/levanify/agent-whiteboard-sdk/blob/e062cab786613a4447b86f75eb47fdcb19e4d091/README.md) | `a3465ce` + local feature map | Key-based MCP, collaborative board and version history |
| [Brain](https://github.com/levanify/agent-brain-sdk/blob/0e9e12952a0acf4598c1f6fb36fe4f1b80264471/README.md) | `241f50b` | Key-based membership, provenance, corrections and MCP operations |
| [Memory](https://github.com/levanify/agent-memory-sdk/blob/caf433644cc16b32fee19db61f62c47ec9d1fb03/README.md) | `ae8a12a` | MCP OAuth, personal visibility and erasure controls |
| [Harness](https://github.com/levanify/agent-harness-sdk/blob/fc97081cf0f673383cb828851555a96fa0aa1c11/README.md) | `33b06cb` | Per-owner MCP connections and multi-provider example |

### External specifications to recheck at implementation

- [MCP Apps overview](https://modelcontextprotocol.io/extensions/apps/overview) and [host capabilities](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostCapabilities.html) define the portable interaction surface.
- [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [OAuth token exchange](https://www.rfc-editor.org/rfc/rfc8693.html) and [MCP tool discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) guide delegation and discovery. Token exchange is the proposed internal design choice.
- [Claude display modes](https://claude.com/docs/connectors/building/mcp-apps/display-modes), [entry points](https://claude.com/docs/connectors/building/mcp-apps/entry-points), [embedded websites](https://claude.com/docs/connectors/building/mcp-apps/embedded-sites) and [connector limits](https://claude.com/docs/connectors/building) cover panel behavior and payload constraints.
- [OpenAI plugin extensions](https://developers.openai.com/plugins/build/extensions), [platform support](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#platform-support), [widget CSP](https://developers.openai.com/plugins/build/chatgpt-ui#content-security-policy-csp) and [authentication](https://developers.openai.com/plugins/build/auth) cover UI and client integration.
- [OpenAI custom MCP administration](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), [submission rules](https://developers.openai.com/plugins/deploy/submission#mcp), [plugin templates](https://developers.openai.com/plugins/build/plugins#package-plugin-templates) and [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) cover installation and rollout limits.
