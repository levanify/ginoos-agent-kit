import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { type Change, Kanban, type Session } from "../dist/index.js";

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

/**
 * Each file is a database as a release left it. `CREATE TABLE IF NOT EXISTS` does nothing to a table
 * that is there, so a new column needs a step of its own. Add a file with each release that changes
 * what is stored, and never edit one.
 */
for (const file of readdirSync(released).filter((x) => x.endsWith(".sql")))
  test(`a database of ${file.replace(".sql", "")} keeps working`, (t) => {
    const folder = mkdtempSync(join(tmpdir(), "kanban-"));
    const path = join(folder, "old.sqlite");
    const old = new DatabaseSync(path);
    old.exec(readFileSync(new URL(file, released), "utf8"));
    old.close();
    const db = new Kanban(path);
    t.after(() => {
      db.close();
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
    assert.equal(w.commit(first).revision, 1, "The retry is not a new change");
    assert.equal(w.get("WEB").revision, 2);
    const [task] = w.search(w.get("WEB").views[0]?.filter);
    assert.equal(task?.title, "Old");
    assert.equal(task.comments[0]?.author.agent?.name, "Planner");
    assert.deepEqual(
      w.inbox().map((notice) => notice.reason),
      ["moved", "comment"],
    );
    assert.equal(w.markRead(3).updated, 2);
    w.commit({
      project: "WEB",
      expectedRevision: 2,
      edits: [
        { type: "move", task: "WEB-1", column: "done" },
        { type: "create", fields: { title: "New" } },
      ],
    });
    assert.deepEqual(
      w.history("WEB").map((event) => event.revision),
      [1, 2, 3],
    );
    assert.equal(db.for({ ...session, actor: ben }).unread(), 2);
  });
