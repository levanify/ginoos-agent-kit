# Agent CRM SDK

Self-hosted CRM for investment and sales teams. Track people, companies, interactions, deals and follow-ups in the browser, from TypeScript, over HTTP or through MCP.

**v0.5.3** · [API and MCP guide](docs/integrations.md) · [Release notes](CHANGELOG.md) · [Roadmap](docs/plan.md) · [Market research](docs/research.md)

![Agent CRM daily workspace with sample data](docs/dashboard.png)

## Try it

Use Node.js 26 and pnpm (`npm install --global pnpm@10.34.11`).

```sh
git clone https://github.com/levanify/miso-agent-stack.git
cd miso-agent-stack/products/crm
pnpm install --frozen-lockfile
pnpm build
pnpm demo
```

Open the private link printed in your terminal. Demo data is fictional and disappears when you stop the process.

1. Search for Noor Khan and select the contact. Choose **+ Log**. Enter the meeting title, notes and related deal.
2. Select **Create a follow-up**, enter the next action, choose the owner and save. The meeting and task commit together.
3. Find the task in **Follow-ups**. Open it to see the source, change its due date or snooze it. Check the circle to finish it.
4. Open **Pipeline** and select Sales, Investment or Fundraising. Open a deal and choose **Edit** to move it. **History** shows who changed what. Use **Reports** to find deals without an open task.

## Keep a workspace on your own computer

Stop the demo. Run `CRM_NAME="Your name" pnpm start` or `docker compose up --build`, and open the link that the first start prints. The browser keeps its token for the tab and removes it from the address bar. Terminal and Docker logs can hold that first token. To avoid printing one, set a strong random `CRM_TOKEN` before the first start. Later starts ignore it.

The address is http://localhost:4620. Change it with `PORT`, `HOST` and `CRM_ORIGIN`. `CRM_ORIGIN` is the address that people type: requests from pages of any other address are refused. Do not expose plain HTTP or the database publicly.

Without Agent Access there is one organization, and members sign in with tokens that you give them on the server:

```sh
pnpm member add "Sales assistant" editor
pnpm member add "Observer" viewer
pnpm member list
pnpm member rotate MEMBER_ID
pnpm member revoke MEMBER_ID
```

Give each agent its own member. With the built-in database, stop CRM before you run a command. In containers that is `docker compose stop`, `docker compose run --rm crm node dist/src/member.js list` and `docker compose start`. With a Postgres server, commands run at any time.

These tokens open nothing once Agent Access is set. Its organizations start empty, and a workspace that was started without Agent Access cannot be moved into one yet.

## Where the data is

CRM keeps everything in Postgres. Without settings, Postgres runs inside CRM and its files are in the folder `data/crm`. That is enough for one server. To run several, or to use a database that you already look after, give CRM a database of its own on a Postgres server.

| Setting         | Meaning                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`  | A Postgres server, such as `postgres://crm:password@db.example.com/crm`. The login owns the database and has the right `CREATEROLE` |
| `DATABASE_POOL` | The most connections of each CRM server. 5 if not set                                                                               |
| `SQLITE_FILE`   | Fills a new, empty database on a server from the file of v0.3 or earlier. Later starts ignore it                                    |
| `CRM_DB`        | Without a server: another folder, or the SQLite file of v0.3 or earlier                                                             |

The built-in database is for one process at a time. A second one is refused, also in another container with the same volume.

All organizations are in one database. Every query names its organization, and Postgres itself refuses to show or change the rows of any other.

## Work with your organization

With [Agent Access](https://github.com/levanify/miso-agent-stack/tree/main/products/access), one CRM serves any number of organizations. People and agents come from there, so there is nobody to add or link here.

1. In the Agent Access checkout, register CRM with the address people will visit. Use HTTPS outside local development.

   ```sh
   pnpm agent-access connect --server http://localhost:8788 --name CRM --url http://localhost:4620 --agents http://localhost:4620/mcp --scopes read,write --out crm.env
   ```

2. In this checkout, build and start CRM with that file. It sets `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET`. Behind a proxy, also set `CRM_ORIGIN` to the public address.

   ```sh
   pnpm build
   node --env-file=/path/to/crm.env dist/src/server.js
   ```

3. Open the address and sign in. Somebody who belongs to several organizations chooses one in the sidebar.

**Who may do what**

- Everybody in an organization is a member of its CRM from their first request, and an editor. Being an administrator of the organization adds nothing. Private records and deal teams apply to administrators as well.
- An agent acts as the person who allowed it, in the organization it was allowed for. It needs the `read` scope for everything and the `write` scope to change anything. A pass for somebody's personal products opens no organization.
- To let somebody only look, run `pnpm member --organization ORGANIZATION_ID role MEMBER_ID viewer` on the server. `pnpm member --organization ORGANIZATION_ID list` has the ids.
- Somebody who leaves the organization is out with their next request. Their records stay, and nothing new can be assigned to them. If they come back they are the same member. A colleague who joins can take a minute to appear in the list of members.

**Miso Agent Stack** uses the same address. Set `CRM_MCP=http://localhost:4620/mcp` on Kit. For Kit the tools have plain names such as `get`, because Kit adds its own prefix. Every other agent sees `crm_get`.

## Who sees what

Editors can change every record they can see, and viewers can read and export those. All members see all people and companies. A deal without a team is shared. Give it `team: []` to keep it to its creator, or list more members. Interactions and tasks that are linked to deals need access to every one of them. A private note or task is only for its creator. These limits are set when a record is created, so that earlier revisions stay protected. Use titles that give nothing away on shared records.

### Import, export and backup

**People → Import CSV** previews up to 1,000 rows with the exact header `name,email,company`. Provide a valid email. The importer skips duplicate emails, invalid rows and ambiguous company matches. It creates missing companies by name. **Reports → Export JSON** downloads the current visible records.

For a full backup of every organization on a Postgres server, use `pg_dump`. For the built-in database, stop CRM and run `pnpm backup data/snapshot.tar` with a new destination. It opens the copy once to see that it works. Protect copies like the live database, including history and token hashes. To test a restore, unpack it and start CRM with it:

```sh
mkdir data/restored && tar -xf data/snapshot.tar -C data/restored
CRM_DB=data/restored PORT=4621 pnpm start
```

Verify records and permissions before switching. Restoring also restores earlier credentials. Revoke or rotate affected tokens.

## Upgrading

**From v0.4.** Make a backup, stop CRM and start the new version. The database does not change, so v0.4 can open it again. The [release notes](CHANGELOG.md) say what programs that import the package have to change.

**From v0.3.** Usually there is nothing to do. Stop every process that uses the database, copy the file `data/crm.sqlite`, and start the new version. The first start moves everything into the folder `data/crm.sqlite.postgres` and compares each row. The old file stays as it was, and changes that are made from now on are not in it. If anything fails, nothing has moved, and the next start tries again.

- To move to a Postgres server instead, set `DATABASE_URL` to an empty database and `SQLITE_FILE` to the old file for the first start. This works only before the new version has its own work in the folder, because the old file does not have it.
- With the built-in database, only one process can use it. An agent that used MCP over stdio beside the server connects to `/mcp` over HTTP instead.
- To go back, start v0.3 with the old file. It has nothing that was written since.

**From v0.2.** Everything above holds as well. The first start takes over the file, which stays as it was.

1. With v0.2 still installed, link everybody who should keep their records: `npm run member -- link ACCESS_PERSON_ID CRM_MEMBER_ID`. Later versions have no such command. Somebody who was not linked gets a new, empty member, and their old one stays in the history as a former member.
2. Stop the server and stdio agents. Make a backup with v0.2 (`npm run backup -- FILE`).
3. A database that was bound to an organization needs the Agent Access settings from now on. All its records, history and receipts go to that organization. Linked people keep their member and role, so viewers stay viewers. Other local tokens stop working for it. **Everybody else in the organization can now sign in**, so check who belongs to it first.
4. Change the registered resource and Kit's `CRM_MCP` from `/kit/mcp` to `/mcp`. Agents that connected to the old address connect again. Remove `CRM_ACCESS_ORGANIZATION`. Set `CRM_ORIGIN` if CRM is behind a proxy. The default port is now 4620 instead of 4600.

A database that was not bound becomes the local organization, and its tokens keep working.

**From v0.1.0.** Its API and MCP could drop a task's own privacy or deal limits when it was attached to a shared interaction. Stored permissions stay as they are, because sharing may have been intended. After the upgrade, run `pnpm privacy review`, with the server stopped if the database is built in. It lists linked tasks that are not private. Ask their creators, then run `pnpm privacy restrict TASK_ID VERSION` for each one that should have been. This makes the task and its history visible to its creator only, gives it back to them and withdraws the receipts that contain it. It cannot be undone in the app, and it cannot recall what was seen or exported before. Add `--organization ORGANIZATION_ID` for a database that was bound.

## Develop

```sh
pnpm check                              # standard, format, lint, types and tests
pnpm build && pnpm test:browser         # once: pnpm exec playwright install chromium
```

The browser test can use another browser with `CHROMIUM=/path/to/chrome`. [AGENTS.md](AGENTS.md) says where things go. The React entry point `agent-crm-sdk/react` exports Queue, Timeline, Board and Avatar. See [the app](app/app.tsx) for how to use them and [its stylesheet](app/style.css) for how they look.

## Scope

CRM is made for small teams. The service reads the workspace into memory per operation, and one organization saves one change at a time. The app refreshes every 20 seconds and on window focus. Follow-ups are in-app, with date-only deadlines. There is no external messaging, background calendar sync, automated AI inference, configurable stage builder or hard deletion. Archive people, organizations and deals instead. Audit snapshots persist. Do not use for regulated production data without security, retention and operational review.

[Original SDK proposal](docs/sdk.md) and [implementation plan](docs/plan.md) describe future work as well. The [integration guide](docs/integrations.md) and running server's [OpenAPI document](http://localhost:4620/openapi.json) describe v0.4.

## Licence

[Apache-2.0](LICENSE)
