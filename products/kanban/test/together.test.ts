/**
 * What stays right when many do something at the same moment. On a server there are two copies of the product, as when
 * it is hosted. In memory there is one, and requests still come between the reads and writes of others.
 */
import assert from "node:assert/strict";
import { openDatabase } from "@agent-kit/database";
import { testDatabase } from "@agent-kit/database/testing";
import { atEnd } from "@agent-kit/testing";
import { type TestContext, test } from "vitest";
import { type Edit, Kanban, KanbanError, type Session } from "../src/index.ts";
import { MIGRATIONS } from "../src/schema.ts";
import { create, openKanban, project, setup } from "./support.ts";

const [ana, ben, cleo] = ["a", "b", "c"].map((id) => ({ id, name: id })) as [
  Session["actor"],
  Session["actor"],
  Session["actor"],
];
const session = (actor: Session["actor"]): Session => ({
  organization: "red",
  actor,
  members: [ana, ben, cleo],
  admin: true,
  write: true,
});
const task = (title: string, assignee: string | null = null): Edit => ({
  type: "create",
  fields: { title, assignee },
});
const start: Edit = { type: "createProject", name: "Web" };

async function copies(t: TestContext, prepare = "") {
  const { url, remove } = await testDatabase();
  const first = await Kanban.open(url);
  if (prepare && url !== "memory:") {
    const db = await openDatabase({
      url,
      name: "kanban",
      migrations: MIGRATIONS,
    });
    await db.run(prepare);
    await db.close();
  }
  const second = url === "memory:" ? first : await Kanban.open(url);
  atEnd(t, async () => {
    await first.close();
    if (second !== first) await second.close();
    await remove();
  });
  /** The copy that this one of many requests comes to. */
  return (i: number, actor = ana) => (i % 2 ? second : first).for(session(actor));
}
const many = <T>(count: number, work: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: count }, (_, i) => work(i)));
/** Of many attempts, those that were done. The others were refused, and with nothing but this code. */
async function done<T>(count: number, code: string, work: (i: number) => Promise<T>) {
  const all = await many(count, (i) =>
    work(i).catch((error) => {
      assert(error instanceof KanbanError, String(error));
      assert.equal(error.code, code);
      return undefined;
    }),
  );
  return all.filter((x) => x !== undefined);
}

test("changes to one project at once are all kept, one after the other", async (t) => {
  const at = await copies(t);
  await at(0).commit({ project, edits: [start] });
  await many(20, (i) => at(i).commit({ project, edits: [task("T" + i)] }));
  const { tasks, revision } = await at(0).get(project);
  assert.equal(revision, 21);
  assert.deepEqual(
    tasks.map(({ id }) => id),
    Array.from({ length: 20 }, (_, i) => "WEB-" + (i + 1)),
  );
  assert.equal(new Set(tasks.map(({ title }) => title)).size, 20);
  assert.deepEqual(
    (await at(1).history(project)).map((event) => event.revision),
    Array.from({ length: 21 }, (_, i) => i + 1),
  );
});

test("a request that is sent many times at once is done once", async (t) => {
  const at = await copies(t);
  const change = { project, requestId: "one", edits: [start, task("Once")] };
  const events = await many(10, (i) => at(i).commit(change));
  for (const event of events) assert.equal(JSON.stringify(event), JSON.stringify(events[0]));
  assert.equal((await at(0).get(project)).tasks.length, 1);
});

test("of many who create one project or change one revision, one can", async (t) => {
  const at = await copies(t);
  const made = await done(8, "conflict", (i) =>
    at(i).commit({ project, edits: [start, task("T" + i)] }),
  );
  assert.equal(made.length, 1);
  const changed = await done(8, "conflict", (i) =>
    at(i).commit({ project, expectedRevision: 1, edits: [task("U" + i)] }),
  );
  assert.equal(changed.length, 1);
  assert.equal((await at(0).get(project)).tasks.length, 2);
});

test("a work limit holds when many take the last place", async (t) => {
  const at = await copies(t);
  const columns = (["todo", "active"] as const).map((stage) => ({
    id: stage,
    name: stage,
    stage,
    limit: stage === "active" ? 2 : null,
  }));
  const tasks = Array.from({ length: 8 }, (_, i) => task("T" + i));
  await at(0).commit({
    project,
    edits: [start, { type: "configure", columns }, ...tasks],
  });
  const moved = await done(8, "conflict", (i) =>
    at(i).commit({
      project,
      edits: [{ type: "move", task: `WEB-${i + 1}`, column: "active" }],
    }),
  );
  assert.equal(moved.length, 2);
  assert.equal((await at(0).search({ column: "active" })).length, 2);
});

/** Time passes between the number of a notice and the end of its transaction, as on a busy server. */
const SLOW = `DO $$ BEGIN
  CREATE FUNCTION wait() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN PERFORM pg_sleep(random() * 0.02); RETURN NULL; END';
  CREATE TRIGGER wait AFTER INSERT ON inbox EXECUTE FUNCTION wait();
END $$`;
test("nobody marks a notice read that they could not see yet", async (t) => {
  const at = await copies(t, SLOW);
  const projects = Array.from({ length: 8 }, (_, i) => "P" + i);
  const shown = new Set<number>();
  const lost: number[] = [];
  let writing = true;
  const reading = many(2, async (i) => {
    for (let last = false; !last;) {
      last = !writing;
      const notices = await at(i, ben).inbox();
      for (const { id, seen } of notices) {
        // It was marked before anybody was shown it.
        if (seen && !shown.has(id)) lost.push(id);
        shown.add(id);
      }
      if (notices[0]) await at(i, ben).markRead(notices[0].id);
    }
  });
  await many(projects.length, async (i) => {
    for (let n = 0; n < 12; n++)
      await at(i + n).commit({
        project: projects[i] ?? "",
        edits: [...(n ? [] : [start]), task("T" + n, "b"), task("U" + n, "b")],
      });
  });
  writing = false;
  await reading;
  assert.deepEqual(lost, []);
  assert(shown.size > 100);
});

test("notices that are marked read twice at once are counted once", async (t) => {
  const at = await copies(t);
  const tasks = Array.from({ length: 50 }, (_, i) => task("T" + i, "b"));
  await at(0).commit({ project, edits: [start, ...tasks] });
  const counts = await many(6, (i) => at(i, ben).markRead(1000));
  assert.equal(
    counts.reduce((sum, { updated }) => sum + updated, 0),
    50,
  );
});

test("a change for people whom nobody asked about is refused", async (t) => {
  const db = await openKanban(t);
  const comment: Edit = { type: "comment", task: "WEB-1", body: "Look" };
  const asking = (asked: string[]) => ({
    ...session(ana),
    members: [ana],
    asked,
  });
  const few = db.for(asking(["a"]));
  await few.commit({ project, edits: [start] });
  await db.for(session(ana)).commit({ project, edits: [task("One", "b")] });
  await assert.rejects(few.commit({ project, edits: [comment] }), {
    code: "conflict",
  });
  assert.equal((await few.get(project)).revision, 2);
  // Whoever was asked about and is no member is not told, and that is fine.
  await db.for(asking(["a", "b"])).commit({ project, edits: [comment] });
  assert.equal(await db.for(session(ben)).unread(), 1);
});

test("whoever gets a task while somebody comments on it hears of the comment", async (t) => {
  const { people, org, a, b, post } = await setup(t);
  const c = people.person("Cleo", org);
  const send = async (cookie: string, ...edits: object[]) => {
    const response = await post("/api/commit", { project, edits }, { cookie });
    const answer = await response.json();
    assert.equal(response.status, 200, JSON.stringify(answer));
    return answer.revision as number;
  };
  await post("/api/commit", create(b.id), { cookie: a.cookie });
  let told = 0;
  for (let round = 0; round < 25; round++) {
    const update = (assignee: string) => ({
      type: "update",
      task: "WEB-1",
      fields: { assignee },
    });
    const comment = { type: "comment", task: "WEB-1", body: "Look" };
    const [given, said] = await Promise.all([
      send(b.cookie, update(c.id)),
      send(a.cookie, comment),
    ]);
    // Cleo has the task before the comment, so she is told of it.
    if (given < said) told++;
    await send(b.cookie, update(b.id));
  }
  const inbox = await (await post("/api/inbox", {}, { cookie: c.cookie })).json();
  const comments = inbox.filter(({ reason }: { reason: string }) => reason === "comment");
  assert.equal(comments.length, told);
});
