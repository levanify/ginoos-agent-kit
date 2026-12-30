import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  type Change,
  type Edit,
  Kanban,
  report,
  type Session,
  select,
} from "../dist/index.js";

type Fields = Extract<Edit, { type: "update" }>["fields"];
const actor = { id: "a", name: "Ana" };
const ben = { id: "b", name: "Ben" };
const s: Session = {
  actor,
  admin: false,
  write: true,
  organization: "red",
  members: [actor, ben],
};
const create = (title: string, fields: Fields = {}): Edit => ({
  type: "create",
  fields: { ...fields, title },
});
const setup: Change = {
  project: "WEB",
  edits: [
    { type: "createProject", name: "Website" },
    create("One", { assignee: "b" }),
    create("Two"),
    create("Three"),
  ],
};
function fixture(t: TestContext) {
  const db = new Kanban();
  t.after(() => db.close());
  const w = db.for(s);
  w.commit(setup);
  return {
    db,
    w,
    read: () => w.get("WEB"),
    task(id: string) {
      const found = w.get("WEB").tasks.find((x) => x.id === id);
      assert(found);
      return found;
    },
    edit: (...edits: Edit[]) => w.commit({ project: "WEB", edits }),
  };
}
test("org isolation, assignment and access control", (t) => {
  const { db, edit, task } = fixture(t);
  assert.equal(task("WEB-1").assignee, "b");
  assert.throws(() => edit(create("Four", { assignee: "c" })), /member/);
  assert.throws(
    () => db.for({ ...s, write: false }).commit(setup),
    /Read-only/,
  );
  const other = db.for({ ...s, organization: "blue" });
  assert.deepEqual(other.list(), []);
  assert.throws(() => other.get("WEB"), /Unknown/);
  other.commit(setup);
  assert.throws(
    () =>
      db
        .for({ ...s, actor: ben })
        .commit({ project: "WEB", edits: [{ type: "configure", name: "No" }] }),
    /admin/,
  );
});
test("rank, WIP, archive, restore and rollback", (t) => {
  const { edit, read, w } = fixture(t);
  const columns = read().columns.map((c) =>
    c.id === "doing" ? { ...c, limit: 1 } : c,
  );
  const move = (task: string): Edit => ({
    type: "move",
    task,
    column: "doing",
  });
  edit({ type: "configure", columns }, move("WEB-1"), {
    type: "move",
    task: "WEB-3",
    column: "backlog",
    before: "WEB-2",
  });
  assert.deepEqual(
    w.search({ column: "backlog" }).map((x) => x.title),
    ["Three", "Two"],
  );
  assert.throws(() => edit(create("Four"), move("WEB-2")), /limit/);
  assert.equal(read().tasks.length, 3);
  assert.equal(w.history("WEB").length, 2);
  const archive = { type: "archive", task: "WEB-1", archived: true } as const;
  edit(archive, move("WEB-2"));
  assert.throws(() => edit({ ...archive, archived: false }), /limit/);
  edit(
    { type: "move", task: "WEB-2", column: "done" },
    { ...archive, archived: false },
  );
  assert.equal(report(read()).done, 1);
  assert.equal(typeof report(read()).averageCycleHours, "number");
});
test("dates, cycles, hierarchy, blocker resolution and saved filters", (t) => {
  const { edit, read, w } = fixture(t);
  const update = (task: string, fields: Fields): Edit => ({
    type: "update",
    task,
    fields,
  });
  assert.throws(() => edit(create("bad", { due: "2026-02-29" })), /date/);
  assert.throws(
    () => edit(create("bad", { start: "2026-05-01", due: "2026-04-30" })),
    /Deadline/,
  );
  assert.throws(() => edit(create("bad", { cycle: "x" })), /cycle/);
  for (const link of [
    (x: string) => ({ parent: x }),
    (x: string) => ({ blockedBy: [x] }),
  ]) {
    assert.throws(
      () =>
        edit(update("WEB-1", link("WEB-2")), update("WEB-2", link("WEB-1"))),
      /Circular/,
    );
  }
  edit(
    {
      type: "saveCycle",
      cycle: { id: "1", name: "One", start: "2026-01-01", end: "2026-01-10" },
    },
    update("WEB-2", {
      cycle: "1",
      parent: "WEB-1",
      kind: "subtask",
      blockedBy: ["WEB-3"],
      priority: "urgent",
      due: "2026-01-05",
      labels: ["API"],
    }),
    {
      type: "saveView",
      view: {
        name: "Hot",
        filter: { blocked: true, label: "API", priority: "urgent" },
      },
    },
  );
  assert.deepEqual(
    w.search(read().views[0]?.filter).map((x) => x.id),
    ["WEB-2"],
  );
  assert.equal(select(read(), { overdue: true }, "2026-01-06").length, 1);
  edit({ type: "move", task: "WEB-3", column: "done" });
  assert.deepEqual(w.search({ blocked: true }), []);
});
test("durable concurrent sessions, stale writes and retry tokens", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "kanban-"));
  const file = join(dir, "test.sqlite");
  const db = new Kanban(file);
  const a = db.for(s);
  a.commit(setup);
  const second = new Kanban(file);
  t.after(() => {
    db.close();
    second.close();
    rmSync(dir, { recursive: true });
  });
  const b = second.for(s);
  const cmd: Change = {
    project: "WEB",
    edits: [create("Four")],
    expectedRevision: 1,
    requestId: "retry",
  };
  const event = a.commit(cmd);
  assert.deepEqual(b.commit(cmd), event);
  assert.throws(() => b.commit({ ...cmd, requestId: "other" }), /changed/);
  assert.throws(
    () => b.commit({ ...cmd, edits: [create("Oops")] }),
    /Request ID/,
  );
  assert.deepEqual(b.history("WEB", 1), [event]);
  assert.equal(b.get("WEB").tasks.length, 4);
});
test("inbox is private, transactional, paginated and scoped by organization", (t) => {
  const { db, w, edit } = fixture(t);
  const bob = db.for({ ...s, actor: ben });
  assert.equal(bob.unread(), 1);
  assert.equal(w.unread(), 0);
  const comment: Edit = {
    type: "comment",
    task: "WEB-1",
    body: "Please review",
  };
  assert.throws(
    () => edit(comment, create("Invalid", { parent: "missing" })),
    /Unknown linked task/,
  );
  assert.equal(bob.unread(), 1);
  edit(comment);
  const [latest, ...older] = bob.inbox();
  assert(latest);
  assert.equal(latest.reason, "comment");
  assert.deepEqual(
    older.map((x) => x.reason),
    ["assigned"],
  );
  assert.deepEqual(bob.inbox(latest.id), older);
  assert.equal(db.for({ ...s, actor: ben, organization: "blue" }).unread(), 0);
  assert.equal(w.markRead(latest.id).updated, 0);
  assert.equal(bob.markRead(latest.id).updated, 2);
  assert.equal(bob.unread(), 0);
});

test("optional properties set to undefined preserve defaults and existing values", (t) => {
  const { edit, task } = fixture(t);
  edit(create("Four", { labels: undefined, priority: undefined }), {
    type: "update",
    task: "WEB-1",
    fields: { assignee: undefined, title: undefined },
  });
  assert.equal(task("WEB-1").assignee, "b");
  assert.equal(task("WEB-1").title, "One");
  assert.deepEqual(task("WEB-4").labels, []);
  assert.equal(task("WEB-4").priority, "none");
});

test("a request ID belongs to one person or agent", (t) => {
  const { db, w } = fixture(t);
  const cmd: Change = {
    project: "WEB",
    edits: [create("Same")],
    requestId: "x",
  };
  const agent = { id: "con", name: "Planner" };
  const revisions = [
    w,
    db.for({ ...s, actor: ben }),
    db.for({ ...s, actor: { ...actor, agent } }),
    w,
  ].map((each) => each.commit(cmd).revision);
  assert.deepEqual(revisions, [2, 3, 4, 2]);
});

test("the creator and organization admins configure a project", (t) => {
  const { db, edit, read } = fixture(t);
  const rename = (name: string): Change => ({
    project: "WEB",
    edits: [{ type: "configure", name }],
  });
  const other = { ...s, actor: ben };
  assert.throws(() => db.for(other).commit(rename("No")), {
    code: "forbidden",
  });
  db.for({ ...other, admin: true }).commit(rename("Admin"));
  assert.equal(read().name, "Admin");
  edit({ type: "configure", archived: true });
  assert.throws(() => edit(create("Late")), { code: "conflict" });
  edit({ type: "configure", archived: false }, create("On time"));
});
