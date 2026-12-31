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
  type Kanban,
  KanbanError,
  type Project,
  type Session,
} from "../dist/index.js";
import { type ToolName, toolNames } from "../dist/tools.js";
import { create, openKanban, setup } from "./support.ts";

const runs = { numRuns: Number(process.env.RUNS ?? 50) };
const people = ["ana", "ben", "cleo"].map((id) => ({ id, name: id }));
const organizations = ["red", "blue"] as const;
const keys = ["WEB", "APP"] as const;
const one = <T>(...from: T[]) => fc.constantFrom(...from);
/** Too much of what is unusual, and every change would be refused. */
const usually = <T, U>(usual: T, unusual: fc.Arbitrary<U>) =>
  fc.oneof(
    { weight: 5, arbitrary: fc.constant(usual) },
    { weight: 1, arbitrary: unusual },
  );
const seldom = <T>(value: fc.Arbitrary<T>) => usually(undefined, value);

const task = fc.oneof(
  { weight: 9, arbitrary: one("WEB-1", "WEB-2") },
  one("WEB-3", "APP-1"),
);
const column = fc.oneof(
  { weight: 9, arbitrary: one("backlog", "todo", "doing", "review", "done") },
  one("later"),
);
const days = { start: "2026-01-01", end: "2026-01-02" };
const day = one("2026-01-01", "2026-01-02", "2026-01-03");
const fields = fc.record(
  {
    assignee: one("ana", "ben", "ben", "cleo", "cleo", "zoe", null),
    kind: one("task", "bug", "subtask"),
    start: usually(null, day),
    due: usually(null, day),
    parent: fc.option(task),
    blockedBy: fc.uniqueArray(task, { maxLength: 2 }),
    cycle: one("c1", "c1", null, "c2"),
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
      .record({ task, column, before: seldom(task) })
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
    .record({ ...of, column: seldom(column), before: seldom(task) })
    .map(
      ({ title, fields, ...e }) =>
        ({ type: "create", fields: { ...fields, title }, ...e }) as Edit,
    );
}
const step = fc.record({
  organization: usually("red", one("blue")),
  actor: one(...people),
  agent: seldom(one({ id: "con", name: "Planner" })),
  admin: one(true, true, false),
  project: usually("WEB", one("APP")),
  edits: fc.array(edit, { minLength: 1, maxLength: 3 }),
  requestId: seldom(one("r1", "r2", "r3")),
  behind: fc.oneof(one(undefined, 0), seldom(one(1))),
});
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

/** Something to work with, so that most changes can be made. */
const start = organizations.flatMap((organization) =>
  keys.map((project): Step => ({
    organization,
    actor: { id: "ana", name: "ana" },
    agent: undefined,
    admin: true,
    project,
    edits: [
      { type: "createProject", name: project },
      { type: "saveCycle", cycle: { id: "c1", name: "One", ...days } },
      { type: "create", fields: { title: "First", assignee: "ben" } },
      { type: "create", fields: { title: "Second" } },
    ],
    requestId: "start",
    behind: undefined,
  })),
);
/** Every story has organizations of its own, so that all of them can share one database. */
let story = 0;
const nameOf = (organization: string) => `${organization}-${story}`;
function sessionOf({ organization, actor, agent, admin }: Step): Session {
  return {
    organization: nameOf(organization),
    actor: agent ? { ...actor, agent } : actor,
    admin,
    write: true,
    members: people,
  };
}
type Everything = Awaited<ReturnType<typeof everything>>;
function changeOf(all: Everything, step: Step): Change {
  const { project, edits, requestId, behind, organization } = step;
  const known = all[organization]?.projects ?? [];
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
/** All that is stored of this story, as people can read it. */
async function everything(db: Kanban) {
  const read = async (name: string) => {
    const organization = nameOf(name);
    const base = { organization, admin: false, write: true, members: people };
    const [w, ...others] = people.map((actor) => db.for({ ...base, actor }));
    assert(w);
    const keys = (await w.list()).map(({ key }) => key);
    return {
      projects: await Promise.all(keys.map((key) => w.get(key))),
      history: await Promise.all(keys.map((key) => w.history(key, 0, 200))),
      inboxes: await Promise.all([w, ...others].map((each) => each.inbox())),
    };
  };
  const all = organizations.map(async (org) => [org, await read(org)] as const);
  return Object.fromEntries(await Promise.all(all));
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
async function attempt(db: Kanban, session: Session, change: Change) {
  try {
    return await db.for(session).commit(change);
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

const stories = (check: (steps: Step[]) => Promise<void>) =>
  fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 5, maxLength: 25 }),
      (steps) => {
        story++;
        return check([...start, ...steps]);
      },
    ),
    runs,
  );

/** Every story reads all that is stored after every change. On a busy computer that is slow. */
const slow = { timeout: Number(process.env.RUNS ?? 50) * 6000 };
/** So that it is about changes and not only about refusals. */
const enough = 0.3;
test(
  "after any changes each project is sound, and a refused change leaves nothing",
  slow,
  async (t) => {
    const db = await openKanban(t);
    let accepted = 0,
      refused = 0;
    await stories(async (steps) => {
      let before = await everything(db);
      for (const each of steps) {
        const change = changeOf(before, each);
        const { organization } = each;
        const event = await attempt(db, sessionOf(each), change);
        const after = await everything(db);
        if (event) accepted++;
        else refused++;
        const other = organizations.find((org) => org !== organization) ?? "";
        assert.deepEqual(after[other], before[other], "Others see nothing");
        const revisions = (all: Everything) =>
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
          const again = await attempt(db, sessionOf(each), change);
          assert.equal(JSON.stringify(again), JSON.stringify(event));
          assert.deepEqual(await everything(db), after);
        }
        before = after;
      }
    });
    const part = accepted / (accepted + refused);
    assert(part > enough, `Only ${part} of the changes were taken`);
  },
);

test(
  "knowing only the people whom a change concerns gives the same as knowing all",
  slow,
  async (t) => {
    const [all, few] = [await openKanban(t), await openKanban(t)];
    await stories(async (steps) => {
      let now = await everything(all);
      for (const each of steps) {
        const change = changeOf(now, each);
        const session = sessionOf(each);
        const asked = await few.for(session).concerns(change);
        const members = people.filter(
          ({ id }) => id === each.actor.id || asked.includes(id),
        );
        const first = await attempt(all, session, change);
        const second = await attempt(
          few,
          { ...session, members, asked },
          change,
        );
        assert.deepEqual(timeless(second ?? null), timeless(first ?? null));
        now = await everything(all);
        assert.deepEqual(timeless(await everything(few)), timeless(now));
      }
    });
  },
);

test(
  "the history of a project makes the same project again",
  slow,
  async (t) => {
    const [db, again] = [await openKanban(t), await openKanban(t)];
    await stories(async (steps) => {
      for (const each of steps)
        await attempt(
          db,
          sessionOf(each),
          changeOf(await everything(db), each),
        );
      const done = await everything(db);
      for (const [organization, { projects, history }] of Object.entries(done))
        for (const [i, { key }] of projects.entries())
          for (const { author, edits } of history[i] ?? [])
            await again
              .for({
                organization: nameOf(organization),
                actor: author,
                members: people,
                admin: true,
                write: true,
              })
              .commit({ project: key, edits: edits.map((e) => e.action) });
      const kept = (all: Everything) =>
        Object.values(all).map(({ projects }) => projects);
      assert.deepEqual(
        timeless(kept(await everything(again))),
        timeless(kept(done)),
      );
    });
  },
);

test("nothing that somebody sends makes a tool fail", async (t) => {
  const { a, post } = await setup(t);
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
