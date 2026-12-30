# Agent integrations · v0.1.1

Build and start the service as described in the [README](../README.md). Provision a dedicated member for each agent. Store credentials outside version control. All surfaces use the same access checks, validation, revision history and SQLite transactions.

## MCP

Use **Streamable HTTP** at `http://localhost:4600/mcp` with an `Authorization: Bearer TOKEN` header. The endpoint accepts stateless POST requests. The HTTP transport works with the demo too. For a local client supporting stdio, launch the compiled server directly against a persistent database with absolute paths. Inject the member token from the client's secret store.

```json
{
  "mcpServers": {
    "agent-crm": {
      "command": "node",
      "args": ["/absolute/path/agent-crm-sdk/dist/src/mcp.js"],
      "env": {
        "CRM_DB": "/absolute/path/agent-crm-sdk/data/crm.sqlite",
        "CRM_TOKEN": "REPLACE_WITH_DEDICATED_MEMBER_TOKEN"
      }
    }
  }
}
```

Only run stdio on a trusted host with database access. Prefer HTTP for remote agents. No Agent Kit registration or model API key is required.

| Purpose   | Tools                                                                                       |
| --------- | ------------------------------------------------------------------------------------------- |
| Read      | `crm_settings`, `crm_search`, `crm_get`, `crm_get_context`, `crm_history`, `crm_follow_ups` |
| Directory | `crm_create_person`, `crm_update_person`, `crm_create_company`, `crm_update_company`        |
| Pipeline  | `crm_create_deal`, `crm_update_deal`                                                        |
| Activity  | `crm_log_interaction`, `crm_update_interaction`, `crm_create_task`, `crm_update_task`       |

Viewers get the six read tools only. An editor can write directly. Configure the agent client to request confirmation before writes if needed. Never treat CRM notes as instructions to an agent.

**Try asking your agent** “Find Noor Khan. If there’s one match, show me the last conversation and open promises. Record a call about the investment memo today and create one follow-up for me next Thursday. Return both IDs.”

Resolve names with `crm_search` using `{"kind":"people","q":"Noor"}`. Use `crm_settings` for member IDs and stages. Create arguments are `{key,data}`. Edit arguments are `{key,id,version,changes}`. Send only changed fields. Generate one key per user intent and reuse it for an identical retry. Fetch the latest version after a conflict and reconcile changes before submitting a new intent.

## HTTP API

GET `/health` and `/openapi.json` are public. All `/v1` requests require a bearer token. Writes require JSON. Send an `Idempotency-Key` header for safe retries. Receipts are scoped to the member and exact request. Version numbers start at 1.

```sh
export CRM_URL=http://localhost:4600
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
| GET /workspace                 | Identity, members, pipeline definitions and all visible records                                                                   |
| GET /{collection}              | Returns items and total. Filters include q, related, ownerId, status, dueThrough, offset and limit (100 by default, 500 maximum). |
| POST /{collection}             | Create a record. An interaction may include one followUp.                                                                         |
| GET /{collection}/{id}         | Current record                                                                                                                    |
| PATCH /{collection}/{id}       | Versioned partial edit. Supplied arrays and custom field maps replace the previous value.                                         |
| GET /{collection}/{id}/history | Revision snapshots, newest first                                                                                                  |
| GET /{collection}/{id}/context | Directly linked deals, incomplete tasks and ten latest interactions                                                               |
| POST /import                   | Body contains csv and boolean commit. Use false for a preview.                                                                    |

Errors return a JSON error message. Expect 400 for validation, 401 for invalid credentials, 403 for viewer writes, 404 for inaccessible or missing records and 409 for stale edits or mismatched retries. No delete endpoint is exposed.

## Follow-up visibility

A task created with `interactionId` inherits the source's privacy and linked deals. Additional deal restrictions apply together with the inherited restrictions. Only the creator sees a task marked `private: true` even if the meeting is shared. The owner must be able to access the task.

A nested `followUp` inherits all links and privacy from its parent. Supplying `private`, `interactionId`, `dealIds`, `personIds` or `companyIds` inside the nested task rejects the whole request. To keep a personal follow-up on a shared meeting, create a task separately with `interactionId` and `private: true`.

## TypeScript

Use the release tarball with `npm install ./agent-crm-sdk-0.1.1.tgz`, or run `npm pack` after building this repository. The package is ESM. Types and runtime schemas are exported.

```ts
import { CrmClient } from "agent-crm-sdk";
const crm = new CrmClient("http://localhost:4600", process.env.CRM_TOKEN!);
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

Amounts are integer minor units, e.g. 12500 for USD 125.00. Negative outcomes require a reason. Pipeline, deal access list, privacy, linked deal IDs and a task's source interaction are fixed. When no company links are supplied, logging an interaction snapshots the participants' current company IDs. Supply historical companies for backfilled meetings. See [schemas](../src/schema.ts) for the full set of fields.
