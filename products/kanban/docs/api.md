# Working with Agent Kanban

## HTTP and MCP

All requests use the same validated operations. An agent presents its Agent Access bearer token with read permission for one organization. Mutations also require write permission. In owner mode the Connect agent dialog provides a separate bearer key. Treat it as a secret.

Send JSON via POST to `/api/<name>`. A browser uses a session cookie, the matching Origin and the `X-Organization` header. The server checks membership on each request. It asks Agent Access once for each, so a request that is under way when somebody's rights end still gets its one answer, and the next one is refused. The optional organization header cannot expand an agent grant. `GET /healthz` needs no login: 200 while the database answers, or else 503. Use the stateless Streamable HTTP endpoint at `/mcp` for agents. It supports POST with JSON responses. Tools have the same names and inputs as HTTP.

| Name | Input | Result |
| --- | --- | --- |
| workspace | `{}` | Organization, member IDs and names, actor, write/admin flags, unread count and project summaries |
| projects | `{ "text":"web" }` or `{}` | Up to 30 active projects by name or key. `next` is the `after` of the following page |
| members | `{ "text":"ana" }` or `{}` | Up to 100 people by name, with their IDs. `next` is the `after` of the following page. `partial` means that the directory could not be read to its end |
| task | `{ "project":"WEB","task":"WEB-1" }` | One task with the revision of its project |
| project | `{ "project":"WEB" }` | Snapshot with revision, tasks including archived items, columns, cycles and views |
| search | `{ "project":"WEB", "filter":{"priority":"urgent"} }` | Tasks in rank order, without description, comments, checklist, links and references: `task` and `project` have them. Omit project to search all active projects |
| metrics | Same input as search with a required project | Task, point and flow totals |
| history | `{ "project":"WEB","after":0,"limit":100 }` | Changes in revision order after the cursor. Limit 1–200 |
| inbox | `{}` or `{"before":30}` | Up to 100 notifications, newest first |
| markRead | `{"through":29}` | Number of own notifications marked read up to that ID |
| commit | One project, 1–100 edits, optional expectedRevision and requestId | Revision, timestamp, author and edits with generated task IDs |

```sh
curl -sS http://localhost:4610/api/workspace -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}'
```

Resolve the assignee from the returned member list. Replace the ID in this example with a current member.

```json
{
  "project": "WEB",
  "expectedRevision": 0,
  "requestId": "launch-1",
  "edits": [
    { "type": "createProject", "name": "Website" },
    { "type": "create", "column": "todo", "fields": {
      "title": "Test the payment flow", "kind": "story", "assignee": "member-id",
      "priority": "high", "due": "2030-05-20", "estimate": 5,
      "checklist": [{ "title": "Test expired cards", "done": false }]
    }}
  ]
}
```

Use the returned revision and task key for the next write. Repeating the same request ID and payload returns the original event. The token is scoped to organization, project, person and agent. Reusing it with another payload or writing a stale revision gives HTTP 409. Read the project and reconsider the edit before retrying. Invalid fields return 400, permission failures 403 and missing objects 404. API bodies are limited to 2 MiB. HTTP auth may challenge with 401. If Agent Access cannot be reached the answer is 502, and nothing was changed. MCP reports tool failures through its protocol.

## Edits

See [the runtime schemas](../src/model.ts) for exact keys and limits. The root export exposes `change`, `edit` and `filters`. `parse(value)` gives the checked value or throws a `KanbanError`, and `safeParse(value)` says which without throwing. `agent-kanban-sdk/effect` has them as Effect schemas.

- `createProject` takes a name and optional description. Project keys start with a capital letter and have up to 12 uppercase letters or digits. Initial column IDs are backlog, todo, doing, review and done.
- `configure` accepts name, description, archived or a complete ordered columns array. Each entry has id, name, stage and limit. Stages are backlog, todo, active, done or canceled. A null limit is unlimited. Move every task including archived tasks out before removing a column. Only the creator or an organization admin can configure a project.
- `create` takes fields and optionally column and before. The default is the first column. `update` takes task and partial fields. Arrays replace the entire value. Null clears a nullable property. Only title is required at creation.
- Fields include title, description, kind, priority (none, low, medium, high, urgent), assignee, start, due, estimate, labels, checklist, parent, blockedBy, cycle and links, each an http or https address. Dates use YYYY-MM-DD. The deadline is inclusive in UTC. Task links stay inside one project. Dependencies are informational. They do not prevent closing a task.
- `move` takes task, column and an optional before task ID. Omit before to append. `archive` takes task and archived. Archiving frees a work slot. Restoring checks the limit again.
- `comment` takes task and body. Changes record the person and any agent acting for them. Assignees receive assignment notifications. Moves and comments notify the assignee and reporter. Authors skip their own notifications.
- `saveCycle` takes a cycle object with id, name, start and end. Reuse the ID to edit it. `saveView` takes a view object with name and filter. Reuse the name to replace it. `deleteView` takes name.
- Filters combine with AND. Use text, column, kind, priority, label, assignee, parent, cycle, closed, blocked, overdue, dueBy or archived. Archived tasks are excluded by default. Closed means done or canceled. Average cycle hours measure first entry to active through most recent completion among currently done tasks with both timestamps. Reopening includes the intervening elapsed time when closed again.

## Embedding

The Node SDK trusts the calling process. Construct a fresh session for every request from verified identity and directory data. A session is a snapshot of permissions. Never accept it from a client or reuse one after membership changes. The bundled server handles this for you. In a large organization `members` can be short: open a workspace with the actor alone, ask your directory about the actor and the IDs that `workspace.concerns(change)` gives, and commit in a session with those who are still members, and with everybody whom you asked about in `asked`. If a task got another assignee meanwhile, the commit is refused with `conflict`: ask again. See [the runnable example](../examples/team.mjs).

`await Kanban.open(url, { pool, sqliteFile })` takes `postgres://...`, a folder for the built-in Postgres, or `memory:`, which is also what it opens without a URL. The SQLite file of a version before 0.4.0 moves by itself into `<file>.postgres`. For a server name it in `sqliteFile`. Everything of a workspace gives a promise. `db.ping()` fails when the database does not answer.

A program with [Effect](https://effect.website) imports `agent-kanban-sdk/effect`: `Boards` is the same as a service, `boardsIn(url)` its layer, and each refusal is an error with a tag. `effect` 4.2.3 is a dependency of this package. Use the same version.

The SDK stores one JSON snapshot per project plus append-only history and a private inbox. Changes to one project happen one after the other, also when several servers share the database. Every row has its organization, and rules in the database keep a query from the rows of others. A folder is for one process: a second one is refused. The folder has to be on a local disk. Stop the server before you copy it. The browser polls for changes every 15 seconds while idle. Large boards and high write concurrency need separate benchmarking.
