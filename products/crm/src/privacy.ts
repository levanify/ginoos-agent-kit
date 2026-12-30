import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { Database, dbPath, type Rows } from "./database.ts";
import { LOCAL } from "./members.ts";
import type { Row } from "./schema.ts";

/** Linked tasks that v0.1.0 may have shown to more people than their creator asked for. */
export function review(rows: Rows) {
  return rows.all(
    `SELECT id, json_extract(body,'$.createdBy') AS creator,
     json_extract(body,'$.createdAt') AS created, json_extract(body,'$.version') AS version
     FROM records WHERE organization=:organization AND kind='tasks'
     AND json_extract(body,'$.interactionId') IS NOT NULL
     AND NOT coalesce(json_extract(body,'$.private'),0)
     ORDER BY created`,
  );
}
/** Makes one of them private to its creator, with its history. Run it in a transaction. */
export function restrict(rows: Rows, id: string, version: number) {
  const stored = rows.get(
    "SELECT body FROM records WHERE organization=:organization AND kind='tasks' AND id=:id",
    { id },
  );
  if (!stored) throw Error("Unknown task");
  const task: Row<"tasks"> = JSON.parse(String(stored.body));
  if (task.private || !task.interactionId)
    throw Error("Expected a non-private linked task");
  if (task.version !== version)
    throw Error("Version changed. Review the task again.");
  task.private = true;
  task.ownerId = task.createdBy;
  task.version++;
  task.updatedAt = new Date().toISOString();
  const body = JSON.stringify(task);
  rows.run(
    "UPDATE records SET body=:body WHERE organization=:organization AND id=:id",
    {
      id,
      body,
    },
  );
  rows.run(
    "INSERT INTO history VALUES(:organization,:id,:version,'local-admin','privacy',:at,:body)",
    { id, version: task.version, at: task.updatedAt, body },
  );
  // Old answers can contain the task. The keys stay taken, so that a retry can neither show the earlier
  // answer nor create the task again.
  rows.run(
    `UPDATE receipts SET result=NULL
     WHERE organization=:organization AND json_extract(result,'$.id')=:id`,
    { id },
  );
}

if (import.meta.main) {
  process.umask(0o077);
  const {
    values: { organization = LOCAL },
    positionals: [action, id, version],
  } = parseArgs({
    allowPositionals: true,
    options: { organization: { type: "string" } },
  });
  if (!existsSync(dbPath())) throw Error(`There is no database at ${dbPath()}`);
  const db = new Database(dbPath());
  const rows = db.of(organization);
  if (action === "review") console.table(review(rows));
  else if (action === "restrict" && id) {
    db.transaction("write", () => restrict(rows, id, Number(version)));
    console.log("Restricted linked task to its creator:", id);
  } else
    throw Error(`Expected one of
  review
  restrict TASK_ID VERSION
With --organization ID for an organization of Agent Access.`);
  db.close();
}
