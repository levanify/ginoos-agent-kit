import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { roleStep } from "@miso-agent-stack/database";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { atEnd } from "@miso-agent-stack/testing";
import { test } from "vitest";
import { type Change, Kanban, type Session } from "../src/index.ts";
import { MIGRATIONS, ROLE } from "../src/schema.ts";

const released = new URL("released/", import.meta.url);
const ana = { id: "a", name: "Ana" },
  ben = { id: "b", name: "Ben" };
const session: Session = {
  organization: "red",
  actor: ana,
  members: [ana, ben],
  admin: false,
  write: true,
};

const versions = readdirSync(released)
  .filter((x) => x.endsWith(".sql"))
  .map((file) => [file.replace(".sql", ""), readFileSync(new URL(file, released), "utf8")]);
/** Each file is a SQLite database as a release left it, and moves to Postgres. Never edit one. */
for (const [version, content] of [
  ...versions,
  ["0.1.0, which had no outcomes,", versions[0]?.[1] + "DROP TABLE outcomes;"],
])
  test(`a database of ${version} keeps working`, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "kanban-"));
    const path = join(folder, "old.sqlite");
    const old = new DatabaseSync(path);
    old.exec(content ?? "");
    old.close();
    const { url, remove } = await testDatabase();
    const open = () =>
      url === "memory:" ? Kanban.open(path) : Kanban.open(url, { sqliteFile: path });
    // It moves once. The second time there is nothing to move.
    await (await open()).close();
    const db = await open();
    atEnd(t, async () => {
      await db.close();
      await remove();
      rmSync(folder, { recursive: true });
    });
    const w = db.for(session);
    const first: Change = {
      project: "WEB",
      expectedRevision: 0,
      requestId: "first",
      edits: [
        { type: "createProject", name: "Website" },
        {
          type: "saveCycle",
          cycle: {
            id: "1",
            name: "One",
            start: "2026-01-01",
            end: "2026-01-10",
          },
        },
        { type: "saveView", view: { name: "Mine", filter: { assignee: "b" } } },
        {
          type: "create",
          fields: {
            title: "Old",
            assignee: "b",
            references: ["kitref.v1." + "a".repeat(40)],
            cycle: "1",
          },
        },
      ],
    };
    assert.equal((await w.commit(first)).revision, 1, "The retry is not a new change");
    assert.equal((await w.get("WEB")).revision, 2);
    const [task] = await w.search((await w.get("WEB")).views[0]?.filter);
    assert.equal(task?.title, "Old");
    assert.equal(task.comments[0]?.author.agent?.name, "Planner");
    assert.deepEqual(
      (await w.inbox()).map((notice) => notice.reason),
      ["moved", "comment"],
    );
    assert.equal((await w.markRead(3)).updated, 2);
    await w.commit({
      project: "WEB",
      expectedRevision: 2,
      edits: [
        { type: "move", task: "WEB-1", column: "done" },
        { type: "create", fields: { title: "New" } },
      ],
    });
    assert.deepEqual(
      (await w.history("WEB")).map((event) => event.revision),
      [1, 2, 3],
    );
    assert.equal(await db.for({ ...session, actor: ben }).unread(), 2);
  });

test("the first step of the database is as it was released", () => {
  const [first = ""] = MIGRATIONS;
  assert.equal(
    createHash("sha256")
      .update(first.replace(roleStep(ROLE), ""))
      .digest("hex"),
    "93729512321951a0d12ce07ea499a52bb03e4b54b65eeb563176064cf825f965",
    "Add a step at the end instead",
  );
});
