# v0.5.3 · A lost connection is said as one

Agent CRM is now in the repository [ginoos-agent-kit](https://github.com/levanify/ginoos-agent-kit), in the folder
`products/crm`. New releases are there, under names such as `crm-v1.2.3`. Older ones stay where they are.

- After "Sign out", the page loads again after a minute at most, whatever the server does, and shows whether somebody is
  still signed in. Before, it could stay as it was without a word.
- `compose.yaml` has a fixed name, `agent-crm-sdk`, so that Docker finds the same volume in every folder. If you started it in a folder with another name, go on with `COMPOSE_PROJECT_NAME=<that name>` in `.env`.
- Of two answers of Agent Access about the members, the newer one counts, also when the older one comes later.
- When the connection to the database is lost for a moment, CRM answers 503 `unavailable`, and when somebody else is changing the same, 503 `busy`. Until now it was 500 `internal`, as for a mistake in CRM. Send a change again with the same key, and it is saved once. `conflict` with 409 is new as well. An older `CrmClient` gives codes that it does not know as `internal`, with the right status.
- An idle connection to the server stays open for 250 seconds, which is longer than load balancers keep one. It was 5 seconds, and then a load balancer in front of CRM answered 502 now and then. When the server stops, they close at once.

# v0.5.2 · The client does not wait without end

1 January 2027

**Upgrade:** stop CRM and start the new version. Nothing has to be set and the database does not change, so you can go back to v0.5.1 in the same way.

- `CrmClient` and the page give up after 2 minutes without a whole answer. Until now they waited for ever when a server or something before it took a request and said nothing. The error says that a change may have been saved. Send it again with the same key, and it is saved once.
- `DATABASE_POOL` has to be at least 1. With 0 CRM started, and then every request failed because it waited for a connection that never came. Now CRM does not start and names the setting.

# v0.5.1 · What was cut off says so

1 January 2027

**Upgrade:** stop CRM and start the new version. Nothing has to be set and the database does not change, so you can go back to v0.5.0 in the same way.

## What breaks, and what to do

Only for programs that serve CRM themselves and close its database:

- A request that had begun and is cut off by closing gets 503 with the code `stopped` and "It may have been saved", and no longer `closed` with "Try again soon". Look whether it was saved, or send it again with the same key. A request that comes after closing gets `closed`, as before.
- The log has one line for each request that was cut off, and one for the first that came too late. In v0.5.0 each later one had a line as well. The words are others: `was cut` and `was refused` in place of `was not answered`.

## What is better

- A call over MCP that is cut off gets this as an answer with its ID, so the agent that waits for it knows which call it was.

## Known limits

- If such a call is cut off before CRM has read it, the answer is the 503 without an ID. With the built-in database that happens when another change holds it up, because there is one connection for everything.

# v0.5.0 · Written with Effect

1 January 2027

**Upgrade:** make a backup, stop CRM and start the new version. Nothing has to be set and the database does not change, so you can go back to v0.4.0 in the same way. With Agent Access, update that first: [v0.5.1](https://github.com/levanify/agent-access-sdk/releases/tag/v0.5.1) repairs a security fault. Then Agent Kit, then CRM.

## What breaks, and what to do

For people and agents, tools, endpoints, commands, pages and stored data are the same. These differ:

- **The log no longer holds what an unexpected error says, because that can be what people wrote.** It holds the kind of error and its place in the code. If something of yours searches the log for such texts, search for the kind.
- `CRM_ORIGIN`, `CRM_NAME` or `CRM_TOKEN` without a value count as not set. Wrong settings are named in one sentence.
- A group of more than 100 MCP messages in one request is refused. Send smaller groups.
- Some MCP calls that were wrong before get another refusal: a resource that does not exist has the code -32602 and not -32603, an empty group of messages gets 400 and not 202, and a tool call without a name gets a sentence.

For programs that import the package:

- `schemas`, `changes` and `filters` throw a `CrmError` with the code `invalid` and the list `issues`, and no longer a `ZodError`. Catch `CrmError` instead. They are objects with only `parse` and `safeParse` now, so `extend`, `shape` and the rest of Zod are gone. Write a schema of your own where you used those.
- An answer that is none of CRM, such as the 502 page of a proxy, is a `CrmError` with the code `internal`, its status and a sentence that people can read. Before, it was a `SyntaxError`. A refusal without a text says so.
- A program that serves CRM itself and has closed the database gets the answer 503 with the code `closed`, and no longer 500 `internal`. The log has one line for each such request.

## What is better

- **With Agent Access:** a session in CRM that somebody kept from before the owner of an address proved that it is theirs ends at once, and not within two minutes. This comes with the client 0.5.1 of Agent Access.
- When the server is told to stop, a write that is running is saved, answered and reported to Agent Access first.
- An import shows and saves the file that was chosen last, also when an earlier and larger one is read later.
- Commands say what is wrong in one line, without the place in the code. Their words and exit codes are the same.
- New: `agent-crm-sdk/effect`, one call with typed refusals for programs on Effect. They need exactly `effect` 4.2.3.

## Known limits

- The page loads 210 kB instead of 107 kB, compressed.
- Reading everything of an organization with 1,000 people took 21 ms in our measurement, and 13 ms before. Small answers take about as long as before.
- Stopping waits eight seconds at most. A write that takes longer is cut off, and its answer does not say whether it was saved. Send it again with the same key.
- The built-in database is still for one process at a time.

# v0.4.0 · Postgres

- CRM keeps its data in Postgres: on a server that `DATABASE_URL` names, or built in, without anything to install. Several CRM servers can share one database.
- **Upgrade:** stop everything that uses `data/crm.sqlite`, make a copy of it, and start. The data moves by itself into the folder `data/crm.sqlite.postgres`, and the old file stays as it was. `SQLITE_FILE` fills a new database on a server from the old file. Read [Upgrading](README.md#upgrading).
- The built-in database is for one process at a time. Stop CRM before you run `pnpm member`, `pnpm privacy` or `pnpm backup`, and connect agents over HTTP and not over stdio while it runs. With a Postgres server all of them work beside it, as before.
- `pnpm backup FILE` writes a `.tar` of the folder now, and only for the built-in database. For a server, use `pg_dump`.
- Without settings, a new CRM keeps its data in the folder `data/crm`. `CRM_DB` names another folder, or the file of an earlier version.
- Postgres itself keeps organizations apart as well, as a second lock behind the checks of CRM.
- `pnpm privacy restrict` is safe while CRM runs with a server.
- Tools, endpoints, answers and tokens are the same.

# v0.3.0 · Many organizations

- One CRM serves any number of Agent Access organizations. Every record, revision, receipt and event belongs to one, and no request reaches another.
- People and agents come from Agent Access. Membership of the organization and the scopes `read` and `write` are enough. The commands `bind`, `link`, `unlink` and `provision` and the setting `CRM_ACCESS_ORGANIZATION` are gone.
- One MCP address, `/mcp`, for Kit and everybody else. `/kit/mcp` is gone. Tool names and inputs are the same.
- Errors have a stable `code` beside the message.
- The page has a sign-in through Agent Access and a choice of organization.
- What agents did in CRM, over MCP or HTTP, is listed in Agent Access: the tool, whether it worked and the id of the record, and no text.
- Fast in large organizations: a request asks Agent Access only about the people it concerns.
- The record view in Kit works under any name that Kit gives to CRM.
- A search finds a record by words from any field, in any order and without accents: `garcia jose` finds José García, and `jose lumen` finds the José who works at Lumen. The best match comes first. Agents, the API and the page search alike.
- Saving a form again after a lost connection no longer creates the record twice, also when something was corrected since.
- A form that is open stays when the session ends, and can be saved after signing in again. Until then the page shows only what was typed. It is never saved as somebody else's who signs in meanwhile: a page sends the header `X-Member`, and the server refuses another member.
- A save that takes long closes only its own form.
- The server stops within seconds, also when the rest of a request never comes.
- An import no longer fails when a quoted cell has spaces around it.
- The package file of a release can be installed in other projects. That of v0.2.0 could not.
- The licence is Apache-2.0.
- The default port is 4620, because Kit uses 4600. The server needs Node 26.
- Existing databases are upgraded on the first start. Read [Upgrading](README.md#upgrading) before: link people with v0.2 first, and make a backup.

# v0.2.0 · Delegated MCP and record views

- Bind a workspace to an Access issuer, project and organization with explicit local member mappings.
- Share one operation catalog across direct and delegated MCP. Expose structured results alongside compatible text and a versioned read-only view.
- Keep local role and deal checks on every request. Correlate managed writes with a gateway trace in the same transaction as the receipt.
- Follow the README for migration, privacy review and rollback. The default standalone credential flow remains available.

# v0.1.1 · Linked follow-up privacy

**Upgrade before using sensitive data.** In v0.1.0, attaching a task to an interaction could replace the task's own privacy and deal restrictions with the interaction's visibility. Existing records keep their stored permissions on upgrade. Review older linked tasks using the [recovery instructions](https://github.com/levanify/agent-crm-sdk/blob/v0.1.1/README.md#upgrading-from-v010).

- Linked tasks keep both the requested and inherited access restrictions across the SDK, API and MCP.
- A nested follow-up inherits its interaction's audience and links. To request narrower visibility, create a separate task with an interaction ID.
- The app supports private tasks on shared interactions and preserves precise timestamps when editing notes.
- CSV imports reject malformed headers. Automated checks cover both MCP transports, version conflicts, privacy recovery and the browser workflow.

# v0.1.0 · First pilot release

- Track people, companies, interactions and follow-ups in a self-hosted workspace.
- Manage Sales, Investment and Fundraising pipelines with stakeholder roles, deal teams and stage history.
- Log a conversation and next action atomically through the browser, typed SDK, HTTP API or MCP.
- Connect agents with 16 MCP tools over Streamable HTTP or stdio. Editors can change visible records. Viewers have six read tools.
- Preview CSV imports, export visible records, inspect revisions and back up SQLite.

Use Node 24.15+ or Docker Compose. See the README for setup. This pilot uses local tokens and manual activity capture. Inbox sync, Agent Access, automated outreach and enterprise controls remain on the roadmap.
