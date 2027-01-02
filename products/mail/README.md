# Agent Mail SDK

A self-hostable email client and TypeScript SDK for Gmail and Outlook. Open a combined inbox, reply from the receiving account and pick up a saved draft in the provider’s own app.

**0.3.1** is for private use. It includes an isolated demo and server-side provider adapters. Automated verification uses generated mail and simulated provider responses. Live OAuth registrations, tenant approval, provider delivery tests and an external security review remain release gates for public use.

## Try it locally

Use Node.js 26 and pnpm (`npm install --global pnpm@10.34.11`).

```sh
git clone https://github.com/levanify/miso-agent-stack.git
cd miso-agent-stack/products/mail
pnpm install
pnpm dev
```

Open [localhost:3000](http://localhost:3000). With no authentication configured, each browser session gets two fictional mailboxes. **Demo sends stay in memory.** A restart clears the demo. To keep real accounts, follow the [private deployment guide](docs/setup.md).

Try opening the retreat message, choosing Reply, attaching a file and closing the editor. Open Drafts to resume it. Choose Review, inspect the recipients and click Send now. The new copy appears in Sent.

## What works in this release

- Multiple accounts, unified and per-account inboxes, thread and message views, native draft editing, rich text, signatures, To/Cc/Bcc, reply all, forward, file attachments and a final review.
- Star or flag, read and unread, archive, trash, restore, bulk actions, inbox undo, Gmail labels, Outlook folders and existing categories.
- Search cached summaries with typed filters or run a bounded body search against providers. Background polling uses Gmail history and Graph per-folder delta. Optional notification hooks wake sync workers.
- Server-side account checks, encrypted records in Postgres, on a server of yours or in a folder, OAuth code flow with PKCE, sanitization and remote image blocking. Duplicate suppression and a separate check for a missing Sent copy.
- Keyboard navigation with J/K, C to compose, R to reply, A to reply all, F to forward, E to archive, / to search and ? for the command list.

## Develop and verify

```sh
pnpm exec playwright install chromium
pnpm check
pnpm pack:sdk
```

The tests also use an installed Chromium at `/usr/bin/chromium` or `CHROMIUM`. The check runs the repository standard, format, lint, type checking, the web and SDK build, service and adapter tests, and real browser tests on desktop and phone-sized viewports. The pack command creates a standalone client tarball under `dist/`. See [SDK examples](docs/sdk.md) and [release verification](docs/release.md).

Read [AGENTS.md](AGENTS.md) before a change. It says where things go and which check enforces each rule.

| Code | Responsibility |
| --- | --- |
| [src/sdk.ts](src/sdk.ts), [src/client.ts](src/client.ts) | The client with promises, and the one for Effect |
| [src/actions.ts](src/actions.ts), [src/mailbox.ts](src/mailbox.ts) | What can be asked for. Account serialization, draft conflicts, submission records and reconciliation |
| [src/gmail.ts](src/gmail.ts), [src/graph.ts](src/graph.ts) | Provider adapters and incremental change tracking |
| [src/store.ts](src/store.ts), [src/oauth.ts](src/oauth.ts) | Storage and mailbox authorization |
| [src/server.ts](src/server.ts), [src/http.ts](src/http.ts), [src/background.ts](src/background.ts), [src/notifications.ts](src/notifications.ts) | Web service, application sessions, background syncs and optional hooks |
| [web](web) | React inbox, reader and composer |
| [tests](tests) | Browser, SDK, storage and provider scenarios |

## Design research

These documents describe the broader product plan. The SDK guide and release notes define the shipped surface.

- [Product roadmap and comparison with Superhuman and Notion Mail](docs/product.md)
- [Review of nine GitHub projects](docs/open-source.md)
- [Provider API and quota guide](docs/providers.md)
- [Proposed SDK and agent architecture](docs/design.md)
- [Original delivery backlog and test plan](docs/delivery.md)

Licensed under [Apache-2.0](LICENSE). Agent Access sign-in is optional. Mail has no tools for AI and stays outside Miso Agent Stack, because of Google's rules on AI access to mail. It takes only the storage package of Miso Agent Stack, which has nothing to do with AI. Snooze, reminders, scheduling and collaboration remain future work.
