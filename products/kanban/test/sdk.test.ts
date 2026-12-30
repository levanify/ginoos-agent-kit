/** What a host that embeds the SDK builds on, beyond the edits and filters of edits.test.ts. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  change,
  defaults,
  type Edit,
  edit,
  filters,
  id,
  Kanban,
  KanbanError,
  key,
  report,
  requireThat,
} from "../dist/index.js";

const ana = { id: "a", name: "Ana" },
  ben = { id: "b", name: "Ben" };
const project = "WEB";
function open(t: TestContext) {
  const db = new Kanban();
  t.after(() => db.close());
  const session = {
    organization: "red",
    members: [ana, ben],
    admin: false,
    write: true,
  };
  const w = db.for({ ...session, actor: ana });
  w.commit({ project, edits: [{ type: "createProject", name: "Web" }] });
  return {
    db,
    w,
    ben: db.for({ ...session, actor: ben }),
    edit: (...edits: Edit[]) => w.commit({ project, edits }),
  };
}

test("a refusal has a code and a message", () => {
  requireThat(true, "Never");
  for (const [given, code] of [
    [undefined, "invalid"],
    ["conflict", "conflict"],
  ] as const) {
    const attempt = () => requireThat(0, "Say why", given);
    assert.throws(attempt, { code, message: "Say why" });
    assert.throws(attempt, KanbanError);
  }
});

test("a new project starts with the default columns", (t) => {
  const { w, edit } = open(t);
  assert.deepEqual(w.get(project).columns, defaults);
  assert.deepEqual(
    defaults.map(({ id, stage }) => [id, stage]),
    [
      ["backlog", "backlog"],
      ["todo", "todo"],
      ["doing", "active"],
      ["review", "active"],
      ["done", "done"],
    ],
  );
  // Those of one project are its own.
  edit({
    type: "configure",
    columns: defaults.map((c) => ({ ...c, name: "x" })),
  });
  assert.equal(defaults[0]?.name, "Backlog");
});

test("the schemas take what the guide shows and nothing else", () => {
  const takes = (
    schema: { safeParse: (x: unknown) => { success: boolean } },
    good: unknown[],
    bad: unknown[],
  ) => {
    for (const x of good) assert(schema.safeParse(x).success, String(x));
    for (const x of bad)
      assert(!schema.safeParse(x).success, JSON.stringify(x));
  };
  takes(key, ["W", "WEB2", "A23456789012"], ["", "web", "2W", "A234567890123"]);
  takes(id, ["x", "x".repeat(160)], ["", "  ", "x".repeat(161), 1]);
  assert.equal(id.parse("  x "), "x");
  const fields = (fields: object) => ({ type: "update", task: "W-1", fields });
  const reference = "kitref.v1." + "a".repeat(32);
  takes(
    edit,
    [
      fields({}),
      fields({ due: "2028-02-29", estimate: 0.5 }),
      fields({ due: null, parent: null, cycle: null, estimate: null }),
      fields({ links: ["https://example.com/a", "http://example.com"] }),
      fields({ links: ["http://localhost:3000/a", "http://wiki/page"] }),
      fields({ links: ["http://192.168.1.5/doc", "https://[::1]/"] }),
      fields({ references: [reference] }),
      { type: "create", fields: { title: "x" } },
    ],
    [
      fields({ due: "2026-02-29" }),
      fields({ due: "2026-1-1" }),
      fields({ estimate: -1 }),
      fields({ links: ["javascript:alert(1)"] }),
      fields({ links: ["ftp://example.com/a"] }),
      fields({ links: ["example.com"] }),
      fields({ references: ["https://example.com"] }),
      fields({ references: Array(21).fill(reference) }),
      fields({ labels: ["x", "x"] }),
      fields({ priority: "later" }),
      fields({ title: " " }),
      fields({ title: "x".repeat(241) }),
      fields({ archived: true }),
      { type: "create", fields: {} },
      { type: "comment", task: "W-1", body: "  " },
      { type: "destroy", task: "W-1" },
    ],
  );
  takes(
    filters,
    [{}, { assignee: null, blocked: false }],
    [{ archived: "yes" }, { nobody: 1 }, { dueBy: "soon" }],
  );
  const edits = (count: number) => Array(count).fill(fields({}));
  takes(
    change,
    [
      { project, edits: edits(100) },
      { project, edits: edits(1), expectedRevision: 0, requestId: "x" },
    ],
    [
      { project, edits: [] },
      { project, edits: edits(101) },
      { project, edits: edits(1), expectedRevision: -1 },
      { project, edits: edits(1), requestId: "" },
      { project, edits: edits(1), actor: "me" },
    ],
  );
});

test("a report counts what the filter selects", (t) => {
  const { w, edit } = open(t);
  const task = (title: string, column: string, fields = {}): Edit => ({
    type: "create",
    column,
    fields: { title, ...fields },
  });
  edit(
    task("One", "done", { estimate: 3, labels: ["x"] }),
    task("Two", "todo", { estimate: 2, due: "2020-01-01", labels: ["x"] }),
    task("Three", "doing", { blockedBy: ["WEB-2"] }),
    task("Four", "backlog", { estimate: 9 }),
    { type: "archive", task: "WEB-4", archived: true },
  );
  const { columns, ...all } = report(w.get(project));
  assert.deepEqual(all, {
    total: 3,
    done: 1,
    points: 5,
    completedPoints: 3,
    overdue: 1,
    blocked: 1,
    // Nothing that is done was ever active.
    averageCycleHours: null,
  });
  assert.deepEqual(
    columns.map(({ count }) => count),
    [0, 1, 1, 0, 1],
  );
  const some = report(w.get(project), { label: "x", overdue: false });
  assert.deepEqual([some.total, some.points, some.overdue], [1, 3, 0]);
  const free = report(w.get(project), { blocked: false });
  assert.deepEqual([free.total, free.blocked], [2, 0]);

  const p = w.get(project);
  const hour = 3_600_000;
  for (const [i, t] of p.tasks.entries()) {
    t.started = new Date(0).toISOString();
    t.completed = i < 2 ? new Date((i + 1) * hour).toISOString() : null;
  }
  assert.equal(report(p).averageCycleHours, 1.5);
});

test("notices are read up to a number and history in parts", (t) => {
  const { w, ben, edit } = open(t);
  edit({ type: "create", fields: { title: "One", assignee: "b" } });
  for (let i = 0; i < 101; i++)
    edit({ type: "comment", task: "WEB-1", body: "Look" });
  const first = ben.inbox();
  assert.equal(first.length, 100);
  const last = first.at(-1)?.id ?? 0;
  const second = ben.inbox(last);
  assert.deepEqual(
    second.map(({ reason }) => reason),
    ["comment", "assigned"],
  );
  assert.deepEqual(ben.markRead(last), { updated: 3 });
  assert.equal(ben.unread(), 99);
  assert(ben.inbox(last).every(({ seen }) => seen));
  for (const wrong of [0, -1, 1.5, Number.NaN])
    assert.throws(() => ben.markRead(wrong), { code: "invalid" });

  const revisions = (...range: number[]) =>
    w.history(project, ...range).map(({ revision }) => revision);
  assert.equal(revisions().length, 100);
  assert.deepEqual(revisions(100), [101, 102, 103]);
  assert.deepEqual(revisions(1, 2), [2, 3]);
  for (const wrong of [[-1], [0, 0], [0, 201], [0.5]])
    assert.throws(() => w.history(project, ...wrong), { code: "invalid" });
  assert.throws(() => w.history("NONE"), { code: "missing" });
});

test("a closed database is not used again", () => {
  const db = new Kanban();
  const w = db.for({
    organization: "red",
    actor: ana,
    members: [ana],
    admin: false,
    write: true,
  });
  db.close();
  assert.throws(() => w.list(), /not open/);
});
