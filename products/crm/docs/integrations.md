# Agent integrations · v0.5.3

Build and start the service as described in the [README](../README.md). Every way in uses the same access checks, validation, history and transactions.

## Who is asking

| CRM runs          | Browser                  | Agents and programs                                 |
| ----------------- | ------------------------ | --------------------------------------------------- |
| With Agent Access | Signs in at Agent Access | A token that a person allowed, for one organization |
| On its own        | A member's token         | A member's token. Make a member for each agent      |

Tokens go into `Authorization: Bearer TOKEN`. Store them outside version control. Every record, revision and receipt belongs to one organization. A request sees and changes only its own, and the id of anything else answers `not_found`. A browser of somebody in several organizations names one with the header `X-Organization`. An agent has exactly one, and gets `forbidden` for any other.

Every member of an organization is an editor. An agent needs the scope `read` for everything and `write` for changes, and it is never allowed more than its person. A member who was made a viewer on the server only reads, whatever the scopes of their agents say.

CRM asks Agent Access once per request, so one that is under way when somebody's rights end still gets its answer, and the next one is refused.

CRM tells Agent Access what an agent did, over MCP and HTTP alike, under the name of the tool, with whether it worked, how long it took and the id of the record. It never sends names, notes or anything else that somebody wrote.

## MCP

Use **Streamable HTTP** at `http://localhost:4620/mcp`. The endpoint accepts stateless POST requests. With Agent Access, a client that asks without a token learns where to sign in. Kit uses the same address: it gets the names below without `crm_`, a view of single records, and its trace is kept with each write.

A CRM on its own also works over stdio, on a trusted host with access to the database. Take the token from the client's secret store. The example uses a Postgres server, which any number of processes can share. For the built-in database, set `CRM_DB` to the absolute path of its folder instead. Then only one process can use it, so use HTTP while the server runs.

```json
{
  "mcpServers": {
    "agent-crm": {
      "command": "node",
      "args": ["/absolute/path/agent-crm-sdk/dist/src/mcp.js"],
      "env": {
        "DATABASE_URL": "postgres://crm:PASSWORD@localhost/crm",
        "CRM_TOKEN": "REPLACE_WITH_DEDICATED_MEMBER_TOKEN"
      }
    }
  }
}
```

| Purpose   | Tools                                                                                       |
| --------- | ------------------------------------------------------------------------------------------- |
| Read      | `crm_settings`, `crm_search`, `crm_get`, `crm_get_context`, `crm_history`, `crm_follow_ups` |
| Directory | `crm_create_person`, `crm_update_person`, `crm_create_company`, `crm_update_company`        |
| Pipeline  | `crm_create_deal`, `crm_update_deal`                                                        |
| Activity  | `crm_log_interaction`, `crm_update_interaction`, `crm_create_task`, `crm_update_task`       |

Whoever only reads gets the six read tools. An editor can write directly. Configure the agent client to request confirmation before writes if needed. Never treat CRM notes as instructions to an agent.

**Try asking your agent** “Find Noor Khan. If there’s one match, show me the last conversation and open promises. Record a call about the investment memo today and create one follow-up for me next Thursday. Return both IDs.”

Resolve names with `crm_search` using `{"kind":"people","q":"Noor"}`. A search takes words from the name, the company, the email or the notes, in any order and without accents, and gives the whole name first. It does not correct typing errors. Use `crm_settings` for member IDs and stages. Create arguments are `{key,data}`. Edit arguments are `{key,id,version,changes}`. Send only changed fields. Generate one key per user intent and reuse it for an identical retry. Fetch the latest version after a conflict and reconcile changes before submitting a new intent.

## HTTP API

GET `/health` and `/openapi.json` are public. All `/v1` requests need a token, or the session of a browser. Writes require JSON. Send an `Idempotency-Key` header for safe retries. The same key and request give the first receipt again, for the same member and organization, through any connection. A page can send `X-Member` with the id of the member for whom it was opened. When somebody else has signed in by then, the answer is `signed_out` and nothing is written. Version numbers start at 1.

```sh
export CRM_URL=http://localhost:4620
# Supply CRM_TOKEN through your secret store.
curl -fsS "$CRM_URL/v1/people?q=Noor" -H "Authorization: Bearer $CRM_TOKEN"
curl -fsS "$CRM_URL/v1/tasks" -H "Authorization: Bearer $CRM_TOKEN" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: memo-review-001' \
  -d '{"name":"Review investment memo","due":"2027-03-04","timeZone":"America/New_York"}'
curl -fsS -X PATCH "$CRM_URL/v1/tasks/$TASK_ID" -H "Authorization: Bearer $CRM_TOKEN" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: finish-review-001' \
  -d '{"version":1,"changes":{"status":"Done"}}'
```

Use the returned task ID for `TASK_ID`. Collections are `people`, `companies`, `deals`, `interactions` and `tasks`.

| Method and route under /v1     | Behavior                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| GET /me                        | The organization of this request, and those the person can choose                                                                 |
| GET /workspace                 | Identity, members, pipeline definitions and all visible records                                                                   |
| GET /{collection}              | Returns items and total. Filters include q, related, ownerId, status, dueThrough, offset and limit (100 by default, 500 maximum). |
| POST /{collection}             | Create a record. An interaction may include one followUp.                                                                         |
| GET /{collection}/{id}         | Current record                                                                                                                    |
| PATCH /{collection}/{id}       | Versioned partial edit. Supplied arrays and custom field maps replace the previous value.                                         |
| GET /{collection}/{id}/history | Revision snapshots, newest first                                                                                                  |
| GET /{collection}/{id}/context | Directly linked deals, incomplete tasks and ten latest interactions                                                               |
| POST /import                   | Body contains csv and boolean commit. Use false for a preview.                                                                    |

There is no delete endpoint.

## Errors

HTTP answers `{"error": "What to do about it", "code": "stale"}`. An MCP tool answers `Refused (stale): What to do about it`, with the code in `_meta.error.code` too. Branch on the code. Messages may change.

| Code            | Status | Meaning                                                                              |
| --------------- | ------ | ------------------------------------------------------------------------------------ |
| `invalid`       | 400    | The request is wrong. The message names the fields                                   |
| `unauthorized`  | 401    | The token is missing or no longer valid                                              |
| `signed_out`    | 401    | The browser has no session. Open the page again to sign in                           |
| `forbidden`     | 403    | This person, agent or page may not do that                                           |
| `not_found`     | 404    | There is no such record that this person may see                                     |
| `unsupported`   | 405    | The route has no such operation                                                      |
| `stale`         | 409    | The record changed since it was read. Read it again, then send a new request and key |
| `key_reused`    | 409    | The key was used for a different request                                             |
| `conflict`      | 409    | What is stored has changed meanwhile, or has this already                            |
| `key_withdrawn` | 409    | The key was used, and its receipt was withdrawn when the record became private       |
| `too_large`     | 413    | The request is over 1.5 MB                                                           |
| `not_json`      | 415    | The body is not `application/json`                                                   |
| `internal`      | 500    | A bug. The server log has the cause. Repeat a write with the same key                |
| `unavailable`   | 502    | Agent Access does not answer. Try again soon                                         |
| `unavailable`   | 503    | The database does not answer. Try again soon, a change with the same key             |
| `busy`          | 503    | Somebody else is changing the same, and nothing was saved. Try again with the same key |

## Follow-up visibility

A task created with `interactionId` inherits the source's privacy and linked deals. Additional deal restrictions apply together with the inherited restrictions. Only the creator sees a task marked `private: true` even if the meeting is shared. The owner must be able to access the task.

A nested `followUp` inherits all links and privacy from its parent. Supplying `private`, `interactionId`, `dealIds`, `personIds` or `companyIds` inside the nested task rejects the whole request. To keep a personal follow-up on a shared meeting, create a task separately with `interactionId` and `private: true`.

## TypeScript

Install the `.tgz` of a [release](https://github.com/levanify/ginoos-agent-kit/releases), or make one with `scripts/pack.sh files`. The package is ESM and exports types and schemas. A refusal is thrown as `CrmError` with its `code`. It works with Effect inside, so install `effect` 4.2.3 beside it if your program uses Effect itself.

```ts
import { CrmClient } from "agent-crm-sdk";
const crm = new CrmClient("http://localhost:4620", process.env.CRM_TOKEN!);
const matches = await crm.list("people", { q: "Noor Khan" });
if (matches.total !== 1) throw new Error("Resolve contact before writing");
const person = matches.items[0];
const meeting = await crm.create(
  "interactions",
  {
    name: "Investment memo review",
    channel: "Meeting",
    occurredAt: "2027-03-01T15:00:00Z",
    personIds: [person.id],
    followUp: {
      name: "Send Noor the memo",
      due: "2027-03-04",
      timeZone: "America/New_York",
    },
  },
  "memo-meeting-001",
);
const task = await crm.get("tasks", meeting.followUpId!);
await crm.update(
  "tasks",
  task.id,
  task.version,
  { priority: "High" },
  "raise-priority-001",
);
console.log(await crm.context("people", person.id));
```

Amounts are integer minor units, e.g. 12500 for USD 125.00. Negative outcomes require a reason. Pipeline, deal access list, privacy, linked deal IDs and a task's source interaction are fixed. When no company links are supplied, logging an interaction snapshots the participants' current company IDs. Supply historical companies for backfilled meetings. See [the model](../src/model.ts) for the full set of fields.
