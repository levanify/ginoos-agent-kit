import test from "node:test";
import assert from "node:assert/strict";
import { Kanban, report, select } from "../dist/index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const actor = { id: "a", name: "Ana" };
const s = {
  actor,
  admin: false,
  write: true,
  organization: "red",
  members: [actor, { id: "b", name: "Ben" }],
};
const create = (title, fields = {}) => ({
  type: "create",
  fields: { title, ...fields },
});
const setup = {
  project: "WEB",
  edits: [
    { type: "createProject", name: "Website" },
    create("One", { assignee: "b" }),
    create("Two"),
    create("Three"),
  ],
};
function fixture(t) {
  const db = new Kanban();
  t.after(() => db.close());
  const w = db.for(s);
  w.commit(setup);
  return {
    db,
    w,
    read: () => w.get("WEB"),
    edit: (...edits) => w.commit({ project: "WEB", edits }),
  };
}
test("org isolation, assignment and access control", (t) => {
  const { db, edit, read } = fixture(t);
  assert.equal(read().tasks[0].assignee, "b");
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
        .for({ ...s, actor: s.members[1] })
        .commit({ project: "WEB", edits: [{ type: "configure", name: "No" }] }),
    /admin/,
  );
});
test("rank, WIP, archive, restore and rollback", (t) => {
  const { edit, read, w } = fixture(t);
  const columns = read().columns;
  columns[2].limit = 1;
  const move = (task) => ({ type: "move", task, column: "doing" });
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
  const archive = { type: "archive", task: "WEB-1", archived: true };
  edit(archive, move("WEB-2"));
  assert.throws(() => edit({ ...archive, archived: false }), /limit/);
  edit(
    { type: "move", task: "WEB-2", column: "done" },
    { ...archive, archived: false },
  );
  assert.equal(report(read()).done, 1);
  assert.ok(report(read()).averageCycleHours >= 0);
});
test("dates, cycles, hierarchy, blocker resolution and saved filters", (t) => {
  const { edit, read, w } = fixture(t);
  const update = (task, fields) => ({ type: "update", task, fields });
  assert.throws(() => edit(create("bad", { due: "2026-02-29" })));
  assert.throws(
    () => edit(create("bad", { start: "2026-05-01", due: "2026-04-30" })),
    /Deadline/,
  );
  assert.throws(() => edit(create("bad", { cycle: "x" })), /cycle/);
  for (const link of [(x) => ({ parent: x }), (x) => ({ blockedBy: [x] })]) {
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
  assert.equal(w.search(read().views[0].filter)[0].id, "WEB-2");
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
  const cmd = {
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
  const bob = db.for({ ...s, actor: s.members[1] });
  assert.equal(bob.unread(), 1);
  assert.equal(w.unread(), 0);
  const comment = { type: "comment", task: "WEB-1", body: "Please review" };
  assert.throws(() => edit(comment, create("Invalid", { parent: "missing" })));
  assert.equal(bob.unread(), 1);
  edit(comment);
  const [latest] = bob.inbox();
  assert.equal(latest.reason, "comment");
  assert.equal(bob.inbox(latest.id)[0].reason, "assigned");
  assert.equal(
    db.for({ ...s, actor: s.members[1], organization: "blue" }).unread(),
    0,
  );
  assert.equal(w.markRead(latest.id).updated, 0);
  assert.equal(bob.markRead(latest.id).updated, 2);
  assert.equal(bob.unread(), 0);
});

test("optional properties set to undefined preserve defaults and existing values", (t) => {
  const { edit, read } = fixture(t);
  edit(create("Four", { labels: undefined, priority: undefined }), {
    type: "update",
    task: "WEB-1",
    fields: { assignee: undefined, title: undefined },
  });
  assert.equal(read().tasks[0].assignee, "b");
  assert.equal(read().tasks[0].title, "One");
  assert.deepEqual(read().tasks.at(-1).labels, []);
  assert.equal(read().tasks.at(-1).priority, "none");
});
