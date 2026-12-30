/**
 * What is true after any changes by anybody. `RUNS` sets how many random stories are tried, and a failure
 * prints the shortest story that breaks a rule, with the seed that repeats it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import {
  type Change,
  type Column,
  type Edit,
  Kanban,
  KanbanError,
  type Project,
  type Session,
} from "../dist/index.js";
import { type ToolName, toolNames } from "../dist/tools.js";
import { create, setup } from "./support.ts";

const runs = { numRuns: Number(process.env.RUNS ?? 100) };
const people = ["ana", "ben", "cleo"].map((id) => ({ id, name: id }));
const organizations = ["red", "blue"];
const keys = ["WEB", "APP"];
const one = <T>(...from: T[]) => fc.constantFrom(...from);
const maybe = <T>(value: fc.Arbitrary<T>) =>
  fc.option(value, { nil: undefined, freq: 2 });

const task = one("WEB-1", "WEB-2", "WEB-3", "APP-1", "APP-2");
const column = one("backlog", "todo", "doing", "review", "done", "later");
const day = one("2026-01-01", "2026-01-02", "2026-01-03");
const fields = fc.record(
  {
    assignee: one("ana", "ben", "cleo", "zoe", null),
    kind: one("task", "bug", "subtask"),
    start: day,
    due: one(null, "2026-01-01", "2026-01-02"),
    parent: fc.option(task),
    blockedBy: fc.uniqueArray(task, { maxLength: 2 }),
    cycle: one("c1", "c2", null),
    labels: fc.uniqueArray(one("x", "y"), { maxLength: 2 }),
  },
  { requiredKeys: [] },
);
const columns = fc
  .uniqueArray(
    fc.record({
      id: column,
      name: one("A", "B"),
      stage: one<Column["stage"]>(
        "backlog",
        "todo",
        "active",
        "done",
        "canceled",
      ),
      limit: one(null, 1, 2),
    }),
    { minLength: 3, maxLength: 6, selector: ({ id }) => id },
  )
  // Most columns stay, or every such edit would be refused for its tasks.
  .map((some): Column[] => [
    ...some,
    ...["backlog", "todo", "doing"]
      .filter((id) => !some.some((c) => c.id === id))
      .map((id): Column => ({ id, name: id, stage: "todo", limit: null })),
  ]);
const title = one("One", "Two");
const edit = fc.oneof(
  { weight: 5, arbitrary: made({ title, fields }) },
  {
    weight: 4,
    arbitrary: fc
      .record({ task, fields })
      .map((e): Edit => ({ type: "update", ...e }) as Edit),
  },
  {
    weight: 4,
    arbitrary: fc
      .record({ task, column, before: maybe(task) })
      .map((e): Edit => ({ type: "move", ...e })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({ task, archived: fc.boolean() })
      .map((e): Edit => ({ type: "archive", ...e })),
  },
  {
    weight: 2,
    arbitrary: task.map((id): Edit => ({
      type: "comment",
      task: id,
      body: "Look",
    })),
  },
  {
    weight: 1,
    arbitrary: columns.map((all): Edit => ({
      type: "configure",
      columns: all,
    })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({ id: one("c1", "c2"), name: title, start: day, end: day })
      .map((cycle): Edit => ({ type: "saveCycle", cycle })),
  },
);
function made(of: { title: fc.Arbitrary<string>; fields: typeof fields }) {
  return fc
    .record({ ...of, column: maybe(column), before: maybe(task) })
    .map(
      ({ title, fields, ...e }) =>
        ({ type: "create", fields: { ...fields, title }, ...e }) as Edit,
    );
}
const step = fc.record({
  organization: fc.oneof(
    { weight: 4, arbitrary: fc.constant("red") },
    one("blue"),
  ),
  actor: one(...people),
  agent: maybe(one({ id: "con", name: "Planner" })),
  admin: fc.boolean(),
  project: fc.oneof({ weight: 4, arbitrary: fc.constant("WEB") }, one("APP")),
  edits: fc.array(edit, { minLength: 1, maxLength: 3 }),
  requestId: maybe(one("r1", "r2", "r3")),
  behind: one(undefined, undefined, 0, 0, 1),
});
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

/** The two projects are there from the start, so that most steps can work. */
const start: Step[] = keys.map((project) => ({
  organization: "red",
  actor: people[0] ?? { id: "", name: "" },
  agent: undefined,
  admin: true,
  project,
  edits: [
    { type: "createProject", name: project },
    { type: "create", fields: { title: "First", assignee: "ben" } },
  ],
  requestId: "start",
  behind: undefined,
}));
function sessionOf({ organization, actor, agent, admin }: Step): Session {
  const who = agent ? { ...actor, agent } : actor;
  return { organization, actor: who, admin, write: true, members: people };
}
function changeOf(db: Kanban, step: Step): Change {
  const { project, edits, requestId, behind, organization } = step;
  const known = everything(db)[organization]?.projects ?? [];
  const revision = known.find((p) => p.key === project)?.revision ?? 0;
  return {
    project,
    edits,
    ...(requestId && { requestId }),
    ...(behind !== undefined && {
      expectedRevision: Math.max(0, revision - behind),
    }),
  };
}
/** All that is stored, as people can read it. */
function everything(db: Kanban) {
  const read = (organization: string) => {
    const base = { organization, admin: false, write: true, members: people };
    const [w, ...others] = people.map((actor) => db.for({ ...base, actor }));
    assert(w);
    const projects = w.list().map(({ key }) => w.get(key));
    return {
      projects,
      history: projects.map(({ key }) => w.history(key, 0, 200)),
      inboxes: [w, ...others].map((each) => each.inbox()),
    };
  };
  return Object.fromEntries(organizations.map((org) => [org, read(org)]));
}
const timeless = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (name, each) =>
      each &&
      ["at", "created", "updated", "started", "completed"].includes(name)
        ? "then"
        : each,
    ),
  );
/** Undefined when it was refused. Anything but a refusal is a bug. */
function attempt(db: Kanban, session: Session, change: Change) {
  try {
    return db.for(session).commit(change);
  } catch (error) {
    assert(
      error instanceof KanbanError || (error as Error).name === "ZodError",
    );
    return undefined;
  }
}
function sound(p: Project) {
  assert.deepEqual(
    p.tasks.map(({ id }) => id).sort(),
    p.tasks.map((_, i) => `${p.key}-${i + 1}`).sort(),
    "Each task has a number of its own",
  );
  for (const { id, limit } of p.columns) {
    const here = p.tasks.filter((t) => !t.archived && t.column === id);
    assert(!limit || here.length <= limit, "A limit holds");
  }
  for (const t of p.tasks) {
    const stage = p.columns.find(({ id }) => id === t.column)?.stage;
    assert(stage, "A task is in a column");
    assert.equal(!!t.completed, stage === "done");
    assert(stage !== "active" || t.started);
    assert(!t.start || !t.due || t.start <= t.due);
    assert(!t.cycle || p.cycles.some(({ id }) => id === t.cycle));
    assert(t.kind !== "subtask" || t.parent);
  }
  for (const linked of ["parent", "blockedBy"] as const) {
    // Takes away what waits for nothing, until nothing is left. A circle would stay.
    let left = p.tasks.map((t) => ({ id: t.id, to: [t[linked] ?? []].flat() }));
    while (left.length) {
      const ids = left.map(({ id }) => id);
      const next = left.filter(({ to }) => to.some((id) => ids.includes(id)));
      assert(next.length < left.length, "Links make no circle");
      left = next;
    }
  }
}

test("after any changes each project is sound, and a refused change leaves nothing", async () => {
  let accepted = 0,
    refused = 0;
  await fc.assert(
    fc.property(fc.array(step, { minLength: 5, maxLength: 25 }), (steps) => {
      const db = new Kanban();
      try {
        for (const each of [...start, ...steps]) {
          const change = changeOf(db, each);
          const { organization } = each;
          const before = everything(db);
          const event = attempt(db, sessionOf(each), change);
          const after = everything(db);
          if (event) accepted++;
          else refused++;
          const other = organizations.find((org) => org !== organization) ?? "";
          assert.deepEqual(after[other], before[other], "Others see nothing");
          const revisions = (all: typeof after) =>
            all[organization]?.projects.find((p) => p.key === each.project)
              ?.revision ?? 0;
          if (!event || event.revision <= revisions(before))
            assert.deepEqual(after, before);
          else assert.equal(revisions(after), revisions(before) + 1);
          for (const { projects, history, inboxes } of Object.values(after)) {
            projects.forEach(sound);
            assert.deepEqual(
              history.map((events) => events.map(({ revision }) => revision)),
              projects.map((p) =>
                Array.from({ length: p.revision }, (_, i) => i + 1),
              ),
            );
            for (const [i, notices] of inboxes.entries())
              assert(notices.every((n) => n.author.id !== people[i]?.id));
          }
          // Sent again with its ID, it is the same change and not another.
          if (event && change.requestId) {
            const again = attempt(db, sessionOf(each), change);
            assert.equal(JSON.stringify(again), JSON.stringify(event));
            assert.deepEqual(everything(db), after);
          }
        }
      } finally {
        db.close();
      }
    }),
    runs,
  );
  assert(accepted > refused / 5, `Only ${accepted} of the steps did anything`);
});

test("knowing only the people whom a change concerns gives the same as knowing all", async () => {
  await fc.assert(
    fc.property(fc.array(step, { minLength: 5, maxLength: 25 }), (steps) => {
      const all = new Kanban(),
        few = new Kanban();
      try {
        for (const each of [...start, ...steps]) {
          const change = changeOf(all, each);
          const session = sessionOf(each);
          const concerned = few.for(session).concerns(change);
          const members = people.filter(
            ({ id }) => id === each.actor.id || concerned.includes(id),
          );
          const first = attempt(all, session, change);
          const second = attempt(few, { ...session, members }, change);
          assert.deepEqual(timeless(second ?? null), timeless(first ?? null));
          assert.deepEqual(
            timeless(everything(few)),
            timeless(everything(all)),
          );
        }
      } finally {
        all.close();
        few.close();
      }
    }),
    runs,
  );
});

test("the history of a project makes the same project again", async () => {
  await fc.assert(
    fc.property(fc.array(step, { minLength: 5, maxLength: 25 }), (steps) => {
      const db = new Kanban(),
        again = new Kanban();
      try {
        for (const each of [...start, ...steps])
          attempt(db, sessionOf(each), changeOf(db, each));
        for (const [organization, { projects, history }] of Object.entries(
          everything(db),
        ))
          for (const [i, { key }] of projects.entries())
            for (const { author, edits } of history[i] ?? [])
              again
                .for({
                  organization,
                  actor: author,
                  members: people,
                  admin: true,
                  write: true,
                })
                .commit({ project: key, edits: edits.map((e) => e.action) });
        const kept = (all: Kanban) =>
          Object.values(everything(all)).map(({ projects }) => projects);
        assert.deepEqual(timeless(kept(again)), timeless(kept(db)));
      } finally {
        db.close();
        again.close();
      }
    }),
    runs,
  );
});

test("nothing that somebody sends makes a tool fail", async (t) => {
  const { a, post } = setup(t);
  const headers = { cookie: a.cookie };
  await post("/api/commit", create(a.id), headers);
  const value = fc.oneof(
    fc.jsonValue(),
    one<unknown>(
      "WEB",
      "WEB-1",
      -1,
      1e300,
      0.5,
      "__proto__",
      "\u0000",
      "' OR 1=1",
    ),
  );
  const names = [
    ...["project", "task", "text", "after", "before", "limit", "through"],
    ...["filter", "edits", "expectedRevision", "requestId"],
  ];
  const input = fc.oneof(
    fc.jsonValue(),
    fc.dictionary(one(...names), value, { maxKeys: 4 }),
    fc.record({ project: fc.constant("WEB"), edits: fc.array(edit) }),
    fc.record(
      {
        project: fc.constant("WEB"),
        after: fc.integer(),
        limit: fc.integer(),
      },
      { requiredKeys: ["project"] },
    ),
  );
  const expected = [200, 400, 403, 404, 409];
  await fc.assert(
    fc.asyncProperty(one<ToolName>(...toolNames), input, async (name, body) => {
      const response = await post("/api/" + name, body, headers);
      assert(expected.includes(response.status), await response.text());
    }),
    { numRuns: runs.numRuns * 10 },
  );
});
