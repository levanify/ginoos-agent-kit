# Agent Kanban

A project board for people and AI agents. Use the self-hosted app, embed the TypeScript SDK or connect an agent over MCP. All three use the same task rules and SQLite database.

![Product launch board with priorities, deadlines, checklists and assignees](docs/board.png)

## Try it locally

Use Node 26 and pnpm 10 (`npm install --global pnpm@10.11.1`). The app uses Node's built-in SQLite.

```sh
git clone https://github.com/levanify/agent-kanban-sdk.git
cd agent-kanban-sdk
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:4600](http://localhost:4600) and enter the temporary owner key printed in your terminal. The demo uses `demo.sqlite`. Single-user mode has one assignee. For an empty workspace run `pnpm build` then `pnpm start`. This uses `kanban.sqlite`. To keep a stable owner login, set a long random `OWNER_KEY` in your environment.

## Work with your organization

1. Start [Agent Access](https://github.com/levanify/agent-access-sdk) and sign in as its operator. Create an organization and invite your colleagues.
2. In **the Agent Access checkout**, register this product with the address people will visit. Use HTTPS outside local development.

   ```sh
   pnpm agent-access connect --server http://localhost:8788 --name Kanban --handle kanban --url http://localhost:4600 --scopes read,write --out kanban.env
   ```

3. In **this checkout**, build the app and start it with the generated file. Keep the file outside the repository. Leave OWNER_KEY and HOST_APP settings unset.

   ```sh
   pnpm build
   node --env-file=../agent-access-sdk/kanban.env dist/server.js
   ```

   The connection uses `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET`. For a reverse proxy set `ORIGIN` to the registered public origin. The server listens on `HOST` (default 127.0.0.1) and `PORT` (default 4600). Set `KANBAN_DB` to choose a persistent file.

4. Sign in, choose an organization in the sidebar and create a project. Choose **New task**, set the assignee, priority and deadline, then save. Your colleague sees the assignment in **Inbox** and **My tasks**.

Every member of the selected organization can read and edit its projects. Project creators and organization admins manage workflow settings and project archival. The server asks the organization directory about an assignee before accepting an assignment. A former member's existing tasks retain their historical ID until reassigned. The workspace picker returns the first 1,000 people. Use the members tool for paged search. A partial directory must never be taken as proof that a person does not exist.

## Plan and deliver

- Rank backlog items and drag tasks through configurable columns with optional work limits.
- Create epics, stories, bugs, tasks, improvements and subtasks. Add a parent, blockers, labels, links, checklists, comments and point estimates.
- Set a start date, deadline and priority. Use Schedule to see deadlines in order. Group tasks into dated cycles.
- Filter by person, priority, type, label, cycle, blocked or overdue status. Save a shared view or find your own work across projects.
- Check completion, work in progress, blocked tasks and elapsed cycle time. Open Activity to see who changed what, including agent attribution.

## Connect an agent

Open **Connect agent** for the MCP address and sign-in details. With Agent Access, use the registered resource and authorize the agent for one organization. In single-user mode use the bearer key shown there.

```sh
claude mcp add --transport http agent-kanban http://localhost:4600/mcp
```

Try asking the agent to find overdue high-priority bugs, list their blockers and propose who should take the next step. A read-only grant allows inspection. A write grant also allows edits on behalf of the person.

## Develop

```sh
pnpm check
node examples/team.mjs
pnpm test:browser
pnpm pack
```

The browser tests start isolated in-memory servers with the Agent Access test provider. Set `CHROMIUM` to your browser, or run `pnpm exec playwright install chromium` once. [AGENTS.md](AGENTS.md) says where things go. Install the resulting tarball in another Node project with `pnpm add /path/to/agent-kanban-sdk-0.3.0.tgz`. Import `Kanban` from `agent-kanban-sdk`. The package also includes the `agent-kanban` server command.

[Runnable SDK example](examples/team.mjs) · [API, MCP and storage guide](docs/api.md) · [Research and scope](docs/research.md) · [What changed](CHANGELOG.md)

The licence is [Apache-2.0](LICENSE). Third-party notices for bundled code are in vendor/.

## In Agent Kit

For managed use, set `KANBAN_MANAGED=1`, `PORT=4610`, `ORIGIN=http://localhost:4610` and a persistent `KANBAN_DB`. Configure the three Agent Access settings for the registered Kanban project. Say who may use it through Kit with `agent-access permit`, as [the installation of Agent Kit](https://github.com/levanify/agent-kit/blob/main/docs/installation.md) shows. The names of its tools there begin with its handle, `kanban_`. The managed server refuses to create a temporary owner. The standalone default stays on 4600.

Kit lists authorized project summaries through Home. Open a project with `kanban_project`, then use `kanban_commit` with its `expectedRevision` (zero for a new project) and a fresh `requestId`. Reusing the same intent and identical payload under the same actor, agent, organization and project returns the original result. A changed payload conflicts. Read a task with `kanban_task`. The MCP Apps view can move a task and refresh the board. Use the tools when the host cannot display the view.

Task fields accept up to 20 opaque `references`. Ask Kit to create or resolve them under the current viewer’s access. Keep titles and shared wording appropriate to the board audience. An unavailable external product cannot prevent a local edit. The private inbox is excluded from Home.

Agent Access lists what agents did here: which tool, how it ended and the ID of the project or task, never a title or a comment. The server tells the rest before it stops on SIGTERM.

Back up the SQLite store before upgrading. The `outcomes` table records commits and inbox acknowledgments in the same transaction, with an optional gateway trace. Keep a single writer per store. A previous build can retain this table, but must not edit tasks containing newer fields. Disable managed access before rolling back and restore a compatible backup on an isolated copy first.
