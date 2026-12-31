import { parseArgs } from "node:util";
import { Database, type Rows } from "./database.ts";
import { LOCAL } from "./members.ts";
import type { Row } from "./schema.ts";

/** Linked tasks that v0.1.0 may have shown to more people than their creator asked for. Oldest first. */
export async function review(rows: Rows) {
  const stored = await rows.all<{ body: string }>(
    "SELECT body FROM records WHERE organization=$1 AND kind='tasks'",
  );
  return stored
    .map(({ body }): Row<"tasks"> => JSON.parse(body))
    .filter((task) => task.interactionId && !task.private)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map(({ id, createdBy: creator, createdAt: created, version }) => ({
      id,
      creator,
      created,
      version,
    }));
}
/** Makes one of them private to its creator, with its history. */
export async function restrict(rows: Rows, id: string, version: number) {
  const stored = await rows.get<{ body: string }>(
    "SELECT body FROM records WHERE organization=$1 AND kind='tasks' AND id=$2",
    [id],
  );
  if (!stored) throw Error("Unknown task");
  const task: Row<"tasks"> = JSON.parse(stored.body);
  if (task.private || !task.interactionId)
    throw Error("Expected a non-private linked task");
  if (task.version !== version)
    throw Error("Version changed. Review the task again.");
  task.private = true;
  task.ownerId = task.createdBy;
  task.version++;
  task.updatedAt = new Date().toISOString();
  const body = JSON.stringify(task);
  await rows.run("UPDATE records SET body=$3 WHERE organization=$1 AND id=$2", [
    id,
    body,
  ]);
  await rows.run(
    `INSERT INTO history(organization,id,version,actor,via,at,body)
     VALUES($1,$2,$3,'local-admin','privacy',$4,$5)`,
    [id, task.version, task.updatedAt, body],
  );
  // Old answers can contain the task. The keys stay taken, so that a retry can neither show the earlier
  // answer nor create the task again. Quotes inside a text have a backslash, so only a field looks like this.
  await rows.run(
    "UPDATE receipts SET result=NULL WHERE organization=$1 AND strpos(result,$2)>0",
    [`"id":${JSON.stringify(id)}`],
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
  if (action !== "review" && !(action === "restrict" && id))
    throw Error(`Expected one of
  review
  restrict TASK_ID VERSION
With --organization ID for an organization of Agent Access.`);
  const db = await Database.fromSettings({ create: false });
  const rows = db.of(organization);
  try {
    if (action === "restrict" && id) {
      await rows.write((rows) => restrict(rows, id, Number(version)));
      console.log("Restricted linked task to its creator:", id);
    } else console.table(await rows.read(review));
  } finally {
    await db.close();
  }
}
