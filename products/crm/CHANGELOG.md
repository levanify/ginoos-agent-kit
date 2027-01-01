# Unreleased · Written with Effect

- Tools, endpoints, commands, pages and stored data are the same. Update and start, nothing else has to be done.
- When the server is told to stop, a write that is running is saved, answered and reported to Agent Access first.
- An import shows and saves the file that was chosen last, also when an earlier and larger one is read later.
- **The log no longer holds what an unexpected error says, because that can be what people wrote.** It holds the kind of error and its place in the code.
- Commands say what is wrong in one line, without the place in the code. Their words and exit codes are the same.
- Wrong settings are named in one sentence. `CRM_ORIGIN`, `CRM_NAME` or `CRM_TOKEN` without a value count as not set.
- A group of more than 100 MCP messages in one request is refused.
- The page loads 210 kB instead of 107 kB, compressed.
- A program that serves CRM itself and has closed the database gets the answer 503 with the code `closed`, and no longer 500 `internal`. The log has one line for each such request.

For programs that import the package:

- `schemas`, `changes` and `filters` throw a `CrmError` with the code `invalid` and the list `issues`, and no longer a `ZodError`. They are objects with only `parse` and `safeParse` now, so `extend`, `shape` and the rest of Zod are gone.
- An answer that is none of CRM, such as the 502 page of a proxy, is a `CrmError` with the code `internal`, its status and a sentence that people can read. Before, it was a `SyntaxError`. A refusal without a text says so.
- New: `agent-crm-sdk/effect`, one call with typed refusals for programs on Effect. They need exactly `effect` 4.2.3.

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
