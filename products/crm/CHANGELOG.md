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
