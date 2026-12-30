# Agent Kanban

A project board for people and AI agents. Use the self-hosted app, embed the TypeScript SDK or connect an agent over MCP. All three use the same task rules and SQLite database.

![Product launch board with priorities, deadlines, checklists and assignees](docs/board.png)

## Try it locally

Use Node 24 and pnpm 11. The app uses Node's built-in SQLite.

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
   pnpm agent-access connect --server http://localhost:8788 --name Kanban --url http://localhost:4600 --scopes read,write --out kanban.env
   ```

3. In **this checkout**, build the app and start it with the generated file. Keep the file outside the repository. Leave OWNER_KEY and HOST_APP settings unset.

   ```sh
   pnpm build
   node --env-file=../agent-access-sdk/kanban.env dist/server.js
   ```

   The connection uses `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET`. For a reverse proxy set `ORIGIN` to the registered public origin. The server listens on `HOST` (default 127.0.0.1) and `PORT` (default 4600). Set `KANBAN_DB` to choose a persistent file.

4. Sign in, choose an organization in the sidebar and create a project. Choose **New task**, set the assignee, priority and deadline, then save. Your colleague sees the assignment in **Inbox** and **My tasks**.

Every member of the selected organization can read and edit its projects. Project creators and organization admins manage workflow settings and project archival. The server checks the organization directory before accepting assignments. A former member's existing tasks retain their historical ID until reassigned. The directory picker currently uses the first Agent Access members page (up to 1,000 people).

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

The browser test starts an isolated in-memory server with the Agent Access test provider. Set `CHROMIUM` if your executable is outside /usr/bin/chromium. Install the resulting tarball in another Node project with `pnpm add /path/to/agent-kanban-sdk-0.1.0.tgz`. Import `Kanban` from `agent-kanban-sdk`. The package also includes the `agent-kanban` server command.

[Runnable SDK example](examples/team.mjs) · [API, MCP and storage guide](docs/api.md) · [Research and scope](docs/research.md)

The vendored Agent Access client 0.2.2 follows [its distribution guide](https://github.com/levanify/agent-access-sdk/blob/main/docs/connect.md). Third-party notices for bundled code are in vendor/.
