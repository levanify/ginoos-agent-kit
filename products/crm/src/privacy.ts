import { DatabaseSync } from "node:sqlite";
import { dbPath } from "./store.js";
import type { Row } from "./schema.js";

// Local maintenance only. Do not create a database for a misspelled path.
export function review(db: DatabaseSync) {
  return db
    .prepare(
      `
 SELECT id, json_extract(body,'$.createdBy') AS creator,
 json_extract(body,'$.createdAt') AS created, json_extract(body,'$.version') AS version
 FROM records WHERE kind='tasks'
 AND json_extract(body,'$.interactionId') IS NOT NULL
 AND NOT coalesce(json_extract(body,'$.private'),0)
 ORDER BY created
 `,
    )
    .all();
}
export function restrict(db: DatabaseSync, id: string, version: number) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const stored = db
      .prepare("SELECT body FROM records WHERE kind='tasks' AND id=?")
      .get(id);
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
    db.prepare("UPDATE records SET body=? WHERE id=?").run(body, id);
    db.prepare("INSERT INTO history VALUES(?,?,?,?,?,?)").run(
      id,
      task.version,
      "local-admin",
      "privacy",
      task.updatedAt,
      body,
    );
    // Old responses can contain the task body. Keep the keys occupied so a
    // retry can neither disclose the previous response nor recreate the task.
    db.prepare(
      "UPDATE receipts SET result=NULL WHERE json_extract(result,'$.id')=?",
    ).run(id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
if (import.meta.main) {
  process.umask(0o077);
  const [action, id, version] = process.argv.slice(2);
  if (action !== "review" && action !== "restrict")
    throw Error("Use review or restrict TASK_ID VERSION");
  const path = dbPath();
  const { realpathSync } = await import("node:fs");
  const db = new DatabaseSync(realpathSync(path), {
    readOnly: action === "review",
  });
  try {
    if (action === "review") console.table(review(db));
    else {
      restrict(db, id, Number(version));
      console.log("Restricted linked task to its creator:", id);
    }
  } finally {
    db.close();
  }
}
