/** Takes back what was shown to more people than its creator asked for. */
import { DateTime, Effect, Schema } from "effect";
import { RowOf } from "./answers.ts";
import { Invalid, NotFound, Stale } from "./errors.ts";
import type { Rows } from "./stored.ts";

const Task = Schema.Struct({ body: Schema.fromJsonString(RowOf("tasks")) });

/** Linked tasks that v0.1.0 may have shown to more people than their creator asked for. Oldest first. */
export const review = (rows: Rows) =>
  Effect.map(
    rows
      .rows(Task)
      .all("SELECT body FROM records WHERE organization=$1 AND kind='tasks'"),
    (stored) =>
      stored
        .map(({ body }) => body)
        .filter((task) => task.interactionId && !task.private)
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map(({ id, createdBy: creator, createdAt: created, version }) => ({
          id,
          creator,
          created,
          version,
        })),
  );
/** Makes one of them private to its creator, with its history. */
export const restrict = Effect.fn("restrict")(function* (
  rows: Rows,
  id: string,
  version: number,
) {
  const stored = yield* rows
    .rows(Task)
    .one(
      "SELECT body FROM records WHERE organization=$1 AND kind='tasks' AND id=$2",
      [id],
    );
  if (!stored) return yield* new NotFound({ message: "Unknown task" });
  const { body: before } = stored;
  if (before.private || !before.interactionId)
    return yield* new Invalid({
      message: "Expected a non-private linked task",
    });
  if (before.version !== version)
    return yield* new Stale({
      message: "Version changed. Review the task again.",
    });
  const task = {
    ...before,
    private: true,
    ownerId: before.createdBy,
    version: version + 1,
    updatedAt: DateTime.formatIso(yield* DateTime.now),
  };
  const body = JSON.stringify(task);
  yield* rows.run(
    "UPDATE records SET body=$3 WHERE organization=$1 AND id=$2",
    [id, body],
  );
  yield* rows.run(
    `INSERT INTO history(organization,id,version,actor,via,at,body)
     VALUES($1,$2,$3,'local-admin','privacy',$4,$5)`,
    [id, task.version, task.updatedAt, body],
  );
  // Old answers can contain the task. The keys stay taken, so that a retry can neither show the earlier
  // answer nor create the task again. Quotes inside a text have a backslash, so only a field looks like this.
  yield* rows.run(
    "UPDATE receipts SET result=NULL WHERE organization=$1 AND strpos(result,$2)>0",
    [`"id":${JSON.stringify(id)}`],
  );
});
