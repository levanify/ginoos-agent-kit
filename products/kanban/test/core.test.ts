import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { testDatabase } from "@agent-kit/database/testing";
import {
  type Change,
  type Edit,
  Kanban,
  report,
  type Session,
  select,
} from "../dist/index.js";
import { openKanban } from "./support.ts";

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
async function fixture(t: TestContext) {
  const db = await openKanban(t);
  const w = db.for(s);
  await w.commit(setup);
  return {
    db,
    w,
    read: () => w.get("WEB"),
    async task(id: string) {
      const found = (await w.get("WEB")).tasks.find((x) => x.id === id);
      assert(found);
      return found;
    },
    edit: (...edits: Edit[]) => w.commit({ project: "WEB", edits }),
  };
}
test("org isolation, assignment and access control", async (t) => {
  const { db, edit, task } = await fixture(t);
  assert.equal((await task("WEB-1")).assignee, "b");
  await assert.rejects(() => edit(create("Four", { assignee: "c" })), /member/);
  await assert.rejects(
    () => db.for({ ...s, write: false }).commit(setup),
    /Read-only/,
  );
  const other = db.for({ ...s, organization: "blue" });
  assert.deepEqual(await other.list(), []);
  await assert.rejects(() => other.get("WEB"), /Unknown/);
  await other.commit(setup);
  await assert.rejects(
    () =>
      db
        .for({ ...s, actor: ben })
        .commit({ project: "WEB", edits: [{ type: "configure", name: "No" }] }),
    /admin/,
  );
});
test("rank, WIP, archive, restore and rollback", async (t) => {
  const { edit, read, w } = await fixture(t);
  const columns = (await read()).columns.map((c) =>
    c.id === "doing" ? { ...c, limit: 1 } : c,
  );
  const move = (task: string): Edit => ({
    type: "move",
    task,
    column: "doing",
  });
  await edit({ type: "configure", columns }, move("WEB-1"), {
    type: "move",
    task: "WEB-3",
    column: "backlog",
    before: "WEB-2",
  });
  assert.deepEqual(
    (await w.search({ column: "backlog" })).map((x) => x.title),
    ["Three", "Two"],
  );
  await assert.rejects(() => edit(create("Four"), move("WEB-2")), /limit/);
  assert.equal((await read()).tasks.length, 3);
  assert.equal((await w.history("WEB")).length, 2);
  const archive = { type: "archive", task: "WEB-1", archived: true } as const;
  await edit(archive, move("WEB-2"));
  await assert.rejects(() => edit({ ...archive, archived: false }), /limit/);
  await edit(
    { type: "move", task: "WEB-2", column: "done" },
    { ...archive, archived: false },
  );
  assert.equal(report(await read()).done, 1);
  assert.equal(typeof report(await read()).averageCycleHours, "number");
});
test("dates, cycles, hierarchy, blocker resolution and saved filters", async (t) => {
  const { edit, read, w } = await fixture(t);
  const update = (task: string, fields: Fields): Edit => ({
    type: "update",
    task,
    fields,
  });
  await assert.rejects(
    () => edit(create("bad", { due: "2026-02-29" })),
    /date/,
  );
  await assert.rejects(
    () => edit(create("bad", { start: "2026-05-01", due: "2026-04-30" })),
    /Deadline/,
  );
  await assert.rejects(() => edit(create("bad", { cycle: "x" })), /cycle/);
  for (const link of [
    (x: string) => ({ parent: x }),
    (x: string) => ({ blockedBy: [x] }),
  ]) {
    await assert.rejects(
      () =>
        edit(update("WEB-1", link("WEB-2")), update("WEB-2", link("WEB-1"))),
      /Circular/,
    );
  }
  await edit(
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
    (await w.search((await read()).views[0]?.filter)).map((x) => x.id),
    ["WEB-2"],
  );
  assert.equal(select(await read(), { overdue: true }, "2026-01-06").length, 1);
  await edit({ type: "move", task: "WEB-3", column: "done" });
  assert.deepEqual(await w.search({ blocked: true }), []);
});
test("durable sessions, stale writes and retry tokens", async (t) => {
  const { url, remove } = await testDatabase();
  const dir = mkdtempSync(join(tmpdir(), "kanban-"));
  const place = url === "memory:" ? join(dir, "boards") : url;
  const db = await Kanban.open(place);
  const a = db.for(s);
  await a.commit(setup);
  const cmd: Change = {
    project: "WEB",
    edits: [create("Four")],
    expectedRevision: 1,
    requestId: "retry",
  };
  const event = await a.commit(cmd);
  await db.close();
  const second = await Kanban.open(place);
  t.after(async () => {
    await second.close();
    await remove();
    rmSync(dir, { recursive: true });
  });
  const b = second.for(s);
  assert.deepEqual(await b.commit(cmd), event);
  await assert.rejects(
    () => b.commit({ ...cmd, requestId: "other" }),
    /changed/,
  );
  await assert.rejects(
    () => b.commit({ ...cmd, edits: [create("Oops")] }),
    /Request ID/,
  );
  assert.deepEqual(await b.history("WEB", 1), [event]);
  assert.equal((await b.get("WEB")).tasks.length, 4);
});
test("inbox is private, transactional, paginated and scoped by organization", async (t) => {
  const { db, w, edit } = await fixture(t);
  const bob = db.for({ ...s, actor: ben });
  assert.equal(await bob.unread(), 1);
  assert.equal(await w.unread(), 0);
  const comment: Edit = {
    type: "comment",
    task: "WEB-1",
    body: "Please review",
  };
  await assert.rejects(
    () => edit(comment, create("Invalid", { parent: "missing" })),
    /Unknown linked task/,
  );
  assert.equal(await bob.unread(), 1);
  await edit(comment);
  const [latest, ...older] = await bob.inbox();
  assert(latest);
  assert.equal(latest.reason, "comment");
  assert.deepEqual(
    older.map((x) => x.reason),
    ["assigned"],
  );
  assert.deepEqual(await bob.inbox(latest.id), older);
  assert.equal(
    await db.for({ ...s, actor: ben, organization: "blue" }).unread(),
    0,
  );
  assert.equal((await w.markRead(latest.id)).updated, 0);
  assert.equal((await bob.markRead(latest.id)).updated, 2);
  assert.equal(await bob.unread(), 0);
});

test("optional properties set to undefined preserve defaults and existing values", async (t) => {
  const { edit, task } = await fixture(t);
  await edit(create("Four", { labels: undefined, priority: undefined }), {
    type: "update",
    task: "WEB-1",
    fields: { assignee: undefined, title: undefined },
  });
  assert.equal((await task("WEB-1")).assignee, "b");
  assert.equal((await task("WEB-1")).title, "One");
  assert.deepEqual((await task("WEB-4")).labels, []);
  assert.equal((await task("WEB-4")).priority, "none");
});

test("a request ID belongs to one person or agent", async (t) => {
  const { db, w } = await fixture(t);
  const cmd: Change = {
    project: "WEB",
    edits: [create("Same")],
    requestId: "x",
  };
  const agent = { id: "con", name: "Planner" };
  const revisions: number[] = [];
  for (const each of [
    w,
    db.for({ ...s, actor: ben }),
    db.for({ ...s, actor: { ...actor, agent } }),
    w,
  ])
    revisions.push((await each.commit(cmd)).revision);
  assert.deepEqual(revisions, [2, 3, 4, 2]);
});

test("the creator and organization admins configure a project", async (t) => {
  const { db, edit, read } = await fixture(t);
  const rename = (name: string): Change => ({
    project: "WEB",
    edits: [{ type: "configure", name }],
  });
  const other = { ...s, actor: ben };
  await assert.rejects(() => db.for(other).commit(rename("No")), {
    code: "forbidden",
  });
  await db.for({ ...other, admin: true }).commit(rename("Admin"));
  assert.equal((await read()).name, "Admin");
  await edit({ type: "configure", archived: true });
  await assert.rejects(() => edit(create("Late")), { code: "conflict" });
  await edit({ type: "configure", archived: false }, create("On time"));
});
