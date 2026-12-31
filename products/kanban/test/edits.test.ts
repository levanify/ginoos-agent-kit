/**
 * Every kind of edit and every filter. A new one does not compile until it has an example here, and the
 * example says who may do it, what it changes and whom it tells.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  type Author,
  type Edit,
  type Filter,
  type Kanban,
  type Project,
  type Session,
  select,
  type Task,
} from "../dist/index.js";
import { openKanban } from "./support.ts";

type Kind = Edit["type"];
const [ana, ben, cleo] = ["ana", "ben", "cleo"].map((id) => ({
  id,
  name: id.toUpperCase(),
})) as [Author, Author, Author];
const session = (actor: Author, more: Partial<Session> = {}): Session => ({
  organization: "red",
  actor,
  members: [ana, ben, cleo],
  admin: false,
  write: true,
  ...more,
});
const project = "WEB";

/** Ana made it. WEB-1 is Ben's and blocks WEB-2, WEB-3 is late and WEB-4 is in the archive. */
async function prepare(t: TestContext) {
  const db = await openKanban(t);
  await fill(db);
  return db;
}
const fill = (db: Kanban, organization = "red") =>
  db.for(session(ana, { organization })).commit({
    project,
    edits: [
      { type: "createProject", name: "Website" },
      {
        type: "saveCycle",
        cycle: cycle("One", "01", "10"),
      },
      {
        type: "saveView",
        view: { name: "Bugs", filter: { kind: "bug", closed: false } },
      },
      {
        type: "create",
        fields: { title: "One", assignee: "ben", labels: ["API"] },
      },
      {
        type: "create",
        column: "doing",
        fields: {
          title: "Two",
          kind: "bug",
          priority: "high",
          cycle: "c1",
          blockedBy: ["WEB-1"],
          parent: "WEB-1",
          due: "9999-01-01",
        },
      },
      {
        type: "create",
        column: "todo",
        fields: { title: "Three", due: "2020-01-01" },
      },
      { type: "create", fields: { title: "Four" } },
      { type: "archive", task: "WEB-4", archived: true },
      {
        type: "create",
        column: "done",
        fields: { title: "Five", due: "2020-01-01", blockedBy: ["WEB-3"] },
      },
    ],
  });
const taskOf = (p: Project, id: string) => {
  const task = p.tasks.find((each) => each.id === id);
  assert(task);
  return task;
};

type Example = {
  edit: Edit;
  /** Everything of the project that is different afterwards, except times. */
  changes: (before: Project) => Partial<Project>;
  /** Who is told, when Cleo does it. */
  tells: string[];
  /** Only for whoever made the project and the admins. */
  owner?: true;
  /** It is refused in a project that is there. */
  onlyNew?: true;
};
/** One task with these fields. */
const change = (id: string, fields: object) => (p: Project) => ({
  tasks: p.tasks.map((t) => (t.id === id ? { ...t, ...fields } : t)),
});
const cycle = (name: string, start: string, end: string) => ({
  id: "c1",
  name,
  start: "2026-01-" + start,
  end: "2026-01-" + end,
});
const created: Task = {
  id: "WEB-6",
  column: "todo",
  title: "Six",
  assignee: "ana",
  reporter: "cleo",
  description: "",
  kind: "task",
  priority: "none",
  archived: false,
  started: null,
  completed: null,
  start: null,
  due: null,
  estimate: null,
  parent: null,
  cycle: null,
  labels: [],
  checklist: [],
  blockedBy: [],
  links: [],
  comments: [],
  created: "",
  updated: "",
};

const edits: Record<Kind, Example> = {
  createProject: {
    edit: { type: "createProject", name: "Website", description: "Ours" },
    changes: () => ({}),
    tells: [],
    onlyNew: true,
  },
  configure: {
    edit: {
      type: "configure",
      name: "Shop",
      description: "New",
      archived: true,
    },
    changes: () => ({ name: "Shop", description: "New", archived: true }),
    tells: [],
    owner: true,
  },
  saveCycle: {
    edit: {
      type: "saveCycle",
      cycle: cycle("First", "02", "02"),
    },
    changes: () => ({
      cycles: [cycle("First", "02", "02")],
    }),
    tells: [],
  },
  saveView: {
    edit: {
      type: "saveView",
      view: { name: "Late", filter: { overdue: true } },
    },
    changes: ({ views }) => ({
      views: [...views, { name: "Late", filter: { overdue: true } }],
    }),
    tells: [],
  },
  deleteView: {
    edit: { type: "deleteView", name: "Bugs" },
    changes: () => ({ views: [] }),
    tells: [],
  },
  create: {
    edit: {
      type: "create",
      column: "todo",
      before: "WEB-3",
      fields: { title: "Six", assignee: "ana" },
    },
    changes: ({ tasks }) => ({
      tasks: tasks.flatMap((t) => (t.id === "WEB-3" ? [created, t] : [t])),
    }),
    tells: ["ana"],
  },
  update: {
    edit: {
      type: "update",
      task: "WEB-2",
      fields: {
        title: "Two!",
        assignee: "ben",
        due: null,
        estimate: 3,
        checklist: [{ title: "Step", done: true }],
      },
    },
    changes: change("WEB-2", {
      title: "Two!",
      assignee: "ben",
      due: null,
      estimate: 3,
      checklist: [{ title: "Step", done: true }],
    }),
    tells: ["ben"],
  },
  move: {
    edit: { type: "move", task: "WEB-1", column: "todo", before: "WEB-3" },
    changes: ({ tasks }) => {
      const [one, two, ...others] = tasks;
      assert(one && two);
      return { tasks: [two, { ...one, column: "todo" }, ...others] };
    },
    tells: ["ben", "ana"],
  },
  archive: {
    edit: { type: "archive", task: "WEB-1", archived: true },
    changes: change("WEB-1", { archived: true }),
    tells: [],
  },
  comment: {
    edit: { type: "comment", task: "WEB-1", body: "Why?" },
    changes: change("WEB-1", {
      comments: [{ author: cleo, at: "", body: "Why?" }],
    }),
    tells: ["ben", "ana"],
  },
};

/** Times are not known before. `started` and `completed` are, except when. */
const timeless = (p: Project): unknown =>
  JSON.parse(
    JSON.stringify(p, (name, value) =>
      value && ["at", "created", "updated"].includes(name) ? "" : value,
    ),
  );
const people = [ana, ben, cleo];
const inboxes = (db: Kanban, organization = "red") =>
  Promise.all(
    people.map((who) => db.for(session(who, { organization })).inbox()),
  );

test("every kind of edit changes what it says and tells whom it concerns", async (t) => {
  for (const [kind, { edit, changes, tells, onlyNew }] of Object.entries(edits))
    await t.test(kind, async (t) => {
      const db = await (onlyNew ? openKanban : prepare)(t);
      const w = db.for(session(cleo));
      const told = (await inboxes(db)).map((list) => list.length);
      const before = onlyNew ? null : await w.get(project);
      // Configuring is for whoever made it. Everything else here is done by Cleo.
      const by = edits[kind as Kind].owner ? db.for(session(ana)) : w;
      const event = await by.commit({ project, edits: [edit] });
      const after = await w.get(project);
      if (before)
        assert.deepEqual(
          timeless(after),
          timeless({ ...before, ...changes(before), revision: 2 }),
        );
      else
        assert.deepEqual(
          [after.name, after.description, after.owner, after.tasks],
          ["Website", "Ours", "cleo", []],
        );
      assert.equal(event.revision, after.revision);
      assert.deepEqual((await w.history(project)).at(-1), event);
      const heard = (await inboxes(db)).flatMap((list, i) =>
        list.length > (told[i] ?? 0) ? [people[i]?.id] : [],
      );
      assert.deepEqual(heard.sort(), [...tells].sort());
    });
});

test("every kind of edit is for members who may write, and settings for the owner and admins", async (t) => {
  for (const [kind, { edit, owner, onlyNew }] of Object.entries(edits))
    await t.test(kind, async (t) => {
      const db = await openKanban(t);
      for (const actor of people)
        for (const admin of [true, false])
          for (const write of [true, false])
            for (const inside of [true, false]) {
              const who = JSON.stringify({ actor, admin, write, inside });
              const organization = who;
              if (!onlyNew) await fill(db, organization);
              const members = inside ? people : [];
              const attempt = async () =>
                db
                  .for(session(actor, { admin, write, members, organization }))
                  .commit({ project, edits: [edit] });
              const allowed =
                inside && write && (!owner || admin || actor === ana);
              const all = async () => {
                const w = db.for(session(ana, { organization }));
                return [
                  await w.list(),
                  await w.search(),
                  await inboxes(db, organization),
                ];
              };
              const before = await all();
              if (allowed) await assert.doesNotReject(attempt, who);
              else {
                await assert.rejects(attempt, { code: "forbidden" }, who);
                assert.deepEqual(await all(), before, who);
              }
            }
    });
});

test("what is archived takes no edits until it is restored", async (t) => {
  const db = await prepare(t);
  const w = db.for(session(ana));
  const attempt = (edit: Edit) => () => w.commit({ project, edits: [edit] });
  for (const { edit } of Object.values(edits))
    if ("task" in edit && edit.type !== "archive")
      await assert.rejects(attempt({ ...edit, task: "WEB-4" }), {
        code: "conflict",
      });
  await attempt({ type: "configure", archived: true })();
  for (const { edit, owner } of Object.values(edits))
    if (!owner)
      await assert.rejects(attempt(edit), { code: "conflict" }, edit.type);
  assert.deepEqual(await w.search(), [], "Nor is it found without its key");
  await attempt({ type: "configure", archived: false })();
  await attempt({ type: "archive", task: "WEB-4", archived: false })();
  await attempt({ type: "comment", task: "WEB-4", body: "Back" })();
});

test("every edit of what is not there is refused", async (t) => {
  const w = (await prepare(t)).for(session(ana));
  const wrong: [Edit, string][] = [
    [{ type: "comment", task: "WEB-9", body: "x" }, "missing"],
    [{ type: "update", task: "WEB-9", fields: {} }, "missing"],
    [{ type: "archive", task: "WEB-9", archived: true }, "missing"],
    [{ type: "move", task: "WEB-9", column: "todo" }, "missing"],
    [{ type: "move", task: "WEB-1", column: "nowhere" }, "invalid"],
    [
      { type: "move", task: "WEB-1", column: "todo", before: "WEB-1" },
      "invalid",
    ],
    [
      { type: "move", task: "WEB-1", column: "todo", before: "WEB-2" },
      "invalid",
    ],
    [{ type: "create", column: "nowhere", fields: { title: "x" } }, "invalid"],
    [{ type: "create", fields: { title: "x", kind: "subtask" } }, "invalid"],
    [
      {
        type: "saveCycle",
        cycle: cycle("x", "02", "01"),
      },
      "invalid",
    ],
    [
      {
        type: "configure",
        columns: [{ id: "a", name: "A", stage: "backlog", limit: null }],
      },
      "invalid",
    ],
    [
      {
        type: "configure",
        columns: ["One", "Two"].map((name) => ({
          id: "a",
          name,
          stage: "todo",
          limit: null,
        })),
      },
      "invalid",
    ],
    [{ type: "createProject", name: "Again" }, "conflict"],
  ];
  const before = await w.get(project);
  for (const [edit, code] of wrong)
    await assert.rejects(
      () => w.commit({ project, edits: [edit] }),
      { code },
      JSON.stringify(edit),
    );
  assert.deepEqual(await w.get(project), before);
  // The page expects revision 0 of a new project.
  const again = { type: "createProject", name: "Again" } as const;
  await assert.rejects(
    () => w.commit({ project, expectedRevision: 0, edits: [again] }),
    { code: "conflict", message: "Project key already in use" },
  );
  await assert.rejects(
    () => w.commit({ project: "NEW", edits: [edits.move.edit] }),
    {
      code: "missing",
    },
  );
});

/** For each filter a value and the tasks that it finds. WEB-4 is only found in the archive. */
const filters: Record<keyof Filter, [Filter, string[]][]> = {
  text: [
    [{ text: "tWo" }, ["WEB-2"]],
    [{ text: "web-3" }, ["WEB-3"]],
    [{ text: "api" }, ["WEB-1"]],
  ],
  column: [[{ column: "doing" }, ["WEB-2"]]],
  kind: [[{ kind: "bug" }, ["WEB-2"]]],
  priority: [[{ priority: "high" }, ["WEB-2"]]],
  assignee: [
    [{ assignee: "ben" }, ["WEB-1"]],
    [{ assignee: null }, ["WEB-2", "WEB-3", "WEB-5"]],
  ],
  label: [[{ label: "API" }, ["WEB-1"]]],
  cycle: [
    [{ cycle: "c1" }, ["WEB-2"]],
    [{ cycle: null }, ["WEB-1", "WEB-3", "WEB-5"]],
  ],
  parent: [
    [{ parent: "WEB-1" }, ["WEB-2"]],
    [{ parent: null }, ["WEB-1", "WEB-3", "WEB-5"]],
  ],
  blocked: [
    [{ blocked: true }, ["WEB-2", "WEB-5"]],
    [{ blocked: false }, ["WEB-1", "WEB-3"]],
  ],
  // What is done is not late.
  overdue: [
    [{ overdue: true }, ["WEB-3"]],
    [{ overdue: false }, ["WEB-1", "WEB-2", "WEB-5"]],
  ],
  archived: [
    [{ archived: true }, ["WEB-4"]],
    [{ archived: false }, ["WEB-1", "WEB-2", "WEB-3", "WEB-5"]],
  ],
  dueBy: [
    [{ dueBy: "2020-01-01" }, ["WEB-3", "WEB-5"]],
    [{ dueBy: "2019-12-31" }, []],
  ],
  closed: [
    [{ closed: true }, ["WEB-5"]],
    [{ closed: false }, ["WEB-1", "WEB-2", "WEB-3"]],
  ],
};
test("every filter finds what it names, alone and with others", async (t) => {
  const w = (await prepare(t)).for(session(ben));
  const all = (await w.get(project)).tasks.map(({ id }) => id);
  const found = async (filter: Filter) =>
    (await w.search(filter, project)).map((x) => x.id);
  const rows = Object.values(filters).flat();
  for (const [filter, expected] of rows)
    assert.deepEqual(
      await found(filter),
      all.filter((id) => expected.includes(id)),
      JSON.stringify(filter),
    );
  // Every other row leaves out what is archived, so nothing is in both.
  const active = rows.filter(([filter]) => !filter.archived);
  for (const [one, first] of active)
    for (const [other, second] of active)
      if (Object.keys(one)[0] !== Object.keys(other)[0])
        assert.deepEqual(
          await found({ ...one, ...other }),
          all.filter((id) => first.includes(id) && second.includes(id)),
          JSON.stringify({ ...one, ...other }),
        );
});
test("what is done or canceled is closed, blocks nothing and is not late", async (t) => {
  const w = (await prepare(t)).for(session(ana));
  const { columns } = await w.get(project);
  const canceled = {
    id: "no",
    name: "No",
    stage: "canceled" as const,
    limit: null,
  };
  await w.commit({
    project,
    edits: [
      { type: "configure", columns: [...columns, canceled] },
      { type: "move", task: "WEB-1", column: "no" },
      { type: "move", task: "WEB-3", column: "no" },
    ],
  });
  const found = async (filter: Filter) =>
    (await w.search(filter)).map(({ id }) => id);
  assert.deepEqual(await found({ closed: true }), ["WEB-5", "WEB-1", "WEB-3"]);
  assert.deepEqual(await found({ blocked: true }), []);
  assert.deepEqual(await found({ overdue: true }), []);
});
test("a task is late from the day after its deadline", async (t) => {
  const p = await (await prepare(t)).for(session(ana)).get(project);
  const late = (today: string) =>
    select(p, { overdue: true }, today).map(({ id }) => id);
  assert.deepEqual(late("2020-01-01"), []);
  assert.deepEqual(late("2020-01-02"), ["WEB-3"]);
  assert.equal(taskOf(p, "WEB-3").completed, null);
});
