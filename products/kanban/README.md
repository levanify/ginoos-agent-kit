# Agent Kanban

A project board for people and AI agents. Use the self-hosted app, embed the TypeScript SDK or connect an agent over MCP. All three use the same task rules and the same Postgres database, which is built in or on your server.

![Product launch board with priorities, deadlines, checklists and assignees](docs/board.png)

## Try it locally

Use Node 26 and pnpm 10 (`npm install --global pnpm@10.11.1`). There is no database to install: Postgres is built in.

```sh
git clone https://github.com/levanify/ginoos-agent-kit.git
cd ginoos-agent-kit/products/kanban
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:4610](http://localhost:4610) and enter the temporary owner key printed in your terminal. The demo keeps its data in the folder `demo.sqlite`. Single-user mode has one assignee. For an empty workspace run `pnpm build` then `pnpm start`. This uses the folder `kanban.sqlite`. To keep a stable owner login, set a long random `OWNER_KEY` in your environment.

## Work with your organization

1. Start [Agent Access](https://github.com/levanify/agent-access-sdk) and sign in as its operator. Create an organization and invite your colleagues.
2. In **the Agent Access checkout**, register this product with the address people will visit. Use HTTPS outside local development.

   ```sh
   pnpm agent-access connect --server http://localhost:8788 --name Kanban --handle kanban --url http://localhost:4610 --scopes read,write --out kanban.env
   ```

3. In **this checkout**, build the app and start it with the generated file. Keep the file outside the repository. Leave OWNER_KEY and HOST_APP settings unset.

   ```sh
   pnpm build
   node --env-file=../agent-access-sdk/kanban.env dist/server.js
   ```

   The connection uses `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET`. For a reverse proxy set `ORIGIN` to the registered public origin. The server listens on `HOST` (default 127.0.0.1) and `PORT` (default 4610). Where the boards are kept is [below](#where-the-boards-are-kept).

4. Sign in, choose an organization in the sidebar and create a project. Choose **New task**, set the assignee, priority and deadline, then save. Your colleague sees the assignment in **Inbox** and **My tasks**.

Every member of the selected organization can read and edit its projects. Project creators and organization admins manage workflow settings and project archival. The server asks the organization directory about an assignee before accepting an assignment. A former member's existing tasks retain their historical ID until reassigned. The workspace picker returns the first 1,000 people. Use the members tool for paged search. A partial directory must never be taken as proof that a person does not exist.

## Where the boards are kept

| Setting | |
| --- | --- |
| `KANBAN_DB` | A folder for the built-in Postgres. One server at a time can use it. `kanban.sqlite` if not set |
| `DATABASE_URL` | `postgres://...`: your own server, in place of the folder. Any number of copies of Kanban can share it |
| `DATABASE_POOL` | Most connections of one copy to that server. 5 if not set |
| `SQLITE_FILE` | Fills a new, empty database on that server from the SQLite file of a version before 0.4.0 |

Give Kanban a database of its own. Its login has to own that database and needs `CREATEROLE`, because every query runs as a role that sees only the rows of one organization. All Kanban databases on one server need the same login.

If `KANBAN_DB` names the SQLite file of an earlier version, its data moves once, at the first start, into the folder `<file>.postgres`. The file stays as it was. Keep the setting as it is, also if you remove the file later.

To back up a folder, stop Kanban and copy it. Of a server, use `pg_dump`. `GET /healthz` answers 200 while the database answers, and 503 when it does not.

## Run it in a container

```sh
docker build --file Dockerfile --tag kanban ../..
docker run --publish 4610:4610 --volume kanban:/kanban/data --env OWNER_KEY kanban
```

It takes the settings above. With `DATABASE_URL` it needs no volume.

## Plan and deliver

- Rank backlog items and drag tasks through configurable columns with optional work limits.
- Create epics, stories, bugs, tasks, improvements and subtasks. Add a parent, blockers, labels, links, checklists, comments and point estimates.
- Set a start date, deadline and priority. Use Schedule to see deadlines in order. Group tasks into dated cycles.
- Filter by person, priority, type, label, cycle, blocked or overdue status. Save a shared view or find your own work across projects.
- Check completion, work in progress, blocked tasks and elapsed cycle time. Open Activity to see who changed what, including agent attribution.

## Connect an agent

Open **Connect agent** for the MCP address and sign-in details. With Agent Access, use the registered resource and authorize the agent for one organization. In single-user mode use the bearer key shown there.

```sh
claude mcp add --transport http agent-kanban http://localhost:4610/mcp
```

Try asking the agent to find overdue high-priority bugs, list their blockers and propose who should take the next step. A read-only grant allows inspection. A write grant also allows edits on behalf of the person.

## Develop

```sh
pnpm check
node examples/team.mjs
pnpm test:browser
pnpm pack
```

The browser tests start isolated in-memory servers with the Agent Access test provider. Set `CHROMIUM` to your browser, or run `pnpm exec playwright install chromium` once. [AGENTS.md](AGENTS.md) says where things go. Install the resulting tarball in another Node project with `pnpm add /path/to/agent-kanban-sdk-0.5.0.tgz`. Open the boards and work for one person:

```js
import { Kanban } from "agent-kanban-sdk";

const db = await Kanban.open("boards"); // a folder, "postgres://..." or "memory:"
const team = db.for({ organization: "studio", actor: ana, members: [ana, ben], write: true, admin: false });
await team.commit({ project: "WEB", edits: [{ type: "createProject", name: "Website" }] });
await db.close();
```

The package also includes the `agent-kanban` server command.

[Runnable SDK example](examples/team.mjs) · [API, MCP and storage guide](docs/api.md) · [Research and scope](docs/research.md) · [What changed](CHANGELOG.md)

The licence is [Apache-2.0](LICENSE). Third-party notices for bundled code are in vendor/.

## In Agent Kit

Connect Kanban to Agent Access as [above](#work-with-your-organization), and set `DATABASE_URL` or a persistent `KANBAN_DB`. Say who may use it through Kit with `agent-access permit`, as [the installation of Agent Kit](https://github.com/levanify/agent-kit/blob/main/docs/installation.md) shows. The names of its tools there begin with its handle, `kanban_`.

Kit lists authorized project summaries through Home. Open a project with `kanban_project`, then use `kanban_commit` with its `expectedRevision` (zero for a new project) and a fresh `requestId`. Reusing the same intent and identical payload under the same actor, agent, organization and project returns the original result. A changed payload conflicts. Read a task with `kanban_task`. The MCP Apps view can move a task and refresh the board. Use the tools when the host cannot display the view.

Task fields accept up to 20 opaque `references`. Ask Kit to create or resolve them under the current viewer’s access. Keep titles and shared wording appropriate to the board audience. An unavailable external product cannot prevent a local edit. The private inbox is excluded from Home.

Agent Access lists what agents did here: which tool, how it ended and the ID of the project or task, never a title or a comment. The server tells the rest before it stops on SIGTERM.

Back up the database before upgrading. The `outcomes` table records commits and inbox acknowledgments in the same transaction, with an optional gateway trace. Disable managed access before rolling back, and restore a compatible backup on an isolated copy first.
