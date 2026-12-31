/**
 * Every tool, tried as everybody who could call it. A new tool does not compile until it has an example
 * here, and the example then runs over MCP and HTTP, for each kind of caller, twice and with bad input.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { contractOf, itemsOf, type ToolLike } from "@agent-kit/product";
import type { ToolName } from "../dist/tools.js";
import { create, project, setup } from "./support.ts";

type Prepared = Awaited<ReturnType<typeof prepare>>;
type Example = {
  input: object;
  /** What of the answer shows that it worked. */
  gives: (p: Prepared) => object;
  /** The ID that Agent Access is told. */
  about?: string;
};
const task = "WEB-1";

/** Bob made a project with a task for Anna and another one, and commented on the first. The agents are Anna's. */
async function prepare(t: TestContext) {
  const w = await setup(t);
  const { edits } = create(w.a.id);
  const comment = { type: "comment", task, body: "Look" };
  const second = { type: "create", fields: { title: "Second" } };
  const bob = { cookie: w.b.cookie };
  const change = { project, edits: [...edits, comment, second] };
  assert.equal((await w.post("/api/commit", change, bob)).status, 200);
  const read = async (path: string, body: object, headers = bob) =>
    (await w.post(path, body, headers)).json();
  /** Everything that a call could change. */
  const stored = async () => [
    await read("/api/project", { project }),
    await read("/api/history", { project }),
    await read("/api/inbox", {}, { cookie: w.a.cookie }),
  ];
  return { ...w, stored };
}

const examples: Record<ToolName, Example> = {
  projects: {
    input: { text: "we" },
    gives: () => ({
      projects: [{ key: project, name: "Web", archived: false, revision: 1 }],
      next: undefined,
    }),
  },
  task: {
    input: { project, task },
    gives: ({ a }) => ({
      project,
      revision: 1,
      task: { id: task, title: "First", assignee: a.id, column: "backlog" },
    }),
    about: task,
  },
  workspace: {
    input: {},
    gives: ({ org, a, b }) => ({
      organization: org,
      actor: { id: a.id, name: "Anna" },
      admin: false,
      write: true,
      delegated: false,
      members: [
        { id: a.id, name: "Anna" },
        { id: b.id, name: "Bob" },
      ],
      directoryPartial: false,
      projects: [{ key: project }],
      unread: 2,
    }),
  },
  members: {
    input: { text: "bo" },
    gives: ({ b }) => ({
      members: [{ id: b.id, name: "Bob" }],
      partial: false,
      next: undefined,
    }),
  },
  inbox: {
    input: { before: 2 },
    gives: ({ b }) => [
      {
        id: 1,
        seen: false,
        task,
        title: "First",
        reason: "assigned",
        author: { id: b.id, name: "Bob" },
      },
    ],
  },
  markRead: { input: { through: 1 }, gives: () => ({ updated: 1 }) },
  project: {
    input: { project },
    gives: ({ b }) => ({
      key: project,
      name: "Web",
      owner: b.id,
      revision: 1,
      tasks: [{ id: task, comments: [{ body: "Look" }] }, { id: "WEB-2" }],
    }),
    about: project,
  },
  search: {
    input: { project, filter: { text: "first", blocked: false } },
    gives: () => [{ id: task }],
    about: project,
  },
  metrics: {
    input: { project, filter: { text: "first" } },
    gives: () => ({ total: 1, done: 0, points: 0, overdue: 0, blocked: 0 }),
    about: project,
  },
  history: {
    input: { project, after: 0, limit: 1 },
    gives: ({ b }) => [
      {
        revision: 1,
        author: { id: b.id, name: "Bob" },
        edits: [{ action: { type: "createProject" } }, { task }, { task }, {}],
      },
    ],
    about: project,
  },
  commit: {
    input: {
      project,
      expectedRevision: 1,
      requestId: "move",
      edits: [{ type: "move", task, column: "doing" }],
    },
    gives: ({ a }) => ({
      revision: 2,
      author: { id: a.id, name: "Anna" },
      edits: [{ task }],
    }),
    about: project,
  },
};
const each = Object.entries(examples) as [ToolName, Example][];
const writes: ToolName[] = ["markRead", "commit"];

/** Of `value` only what `like` names. Lists have to be equally long. */
function part(value: unknown, like: unknown): unknown {
  if (Array.isArray(value) && Array.isArray(like))
    return value.map((one, i) => (i < like.length ? part(one, like[i]) : one));
  if (typeof value !== "object" || typeof like !== "object" || !value || !like)
    return value;
  const known: Record<string, unknown> = { ...value };
  return Object.fromEntries(
    Object.entries(like).map(([name, one]) => [name, part(known[name], one)]),
  );
}

test("every tool gives the same over MCP and HTTP, to an agent and to its person", async (t) => {
  for (const [name, { input, gives }] of each)
    await t.test(name, async (t) => {
      const [first, second, third] = [
        await prepare(t),
        await prepare(t),
        await prepare(t),
      ];
      const result = await first.agent(["read", "write"]).call(name, input);
      const text = JSON.parse(result.content[0].text);
      assert(!result.isError, result.content[0].text);
      const { structuredContent } = result;
      assert.deepEqual(
        structuredContent,
        Array.isArray(text) ? { items: text } : text,
      );
      assert.deepEqual(part(text, gives(first)), gives(first));

      const { headers } = second.agent(["read", "write"]);
      for (const [p, as] of [
        [second, headers],
        [third, { cookie: third.a.cookie }],
      ] as const) {
        const response = await p.post("/api/" + name, input, as);
        const answer = await response.json();
        assert.equal(response.status, 200, JSON.stringify(answer));
        assert.deepEqual(part(answer, gives(p)), gives(p));
        assert.deepEqual(Object.keys(answer), Object.keys(text));
      }
    });
});

test("every tool is refused to whoever may not use it, and nothing changes", async (t) => {
  for (const [name, { input }] of each)
    await t.test(name, async (t) => {
      const p = await prepare(t);
      const before = await p.stored();
      const reader = p.agent(["read"]).headers;
      const writer = p.agent(["read", "write"]).headers;
      const blind = p.agent(["write"]).headers;
      const gone = p.people.allow(p.a.id, { organization: p.org });
      p.people.disallow(gone);
      const { cookie } = p.a;
      const left = p.people.person("Lea", p.org);
      const leaving = p.people.allow(left.id, { organization: p.org });
      p.people.leave(left.id, p.org);
      const callers: [string, Record<string, string>, number][] = [
        ["nobody", {}, 401],
        ["another website", { cookie, origin: "https://other.test" }, 403],
        [
          "an agent on another website",
          { ...writer, origin: "https://other.test" },
          403,
        ],
        ["a page without an origin", { cookie, origin: "" }, 403],
        ["somebody of another organization", { cookie: p.c.cookie }, 403],
        ["somebody who left", { cookie: left.cookie }, 403],
        [
          "an agent of somebody who left",
          { authorization: "Bearer " + leaving },
          401,
        ],
        ["an agent that lost access", { authorization: "Bearer " + gone }, 401],
        [
          "an agent in another organization",
          { ...writer, "x-organization": p.other },
          403,
        ],
        ["an agent that may not read", blind, 403],
        [
          "an agent that may only read",
          reader,
          writes.includes(name) ? 403 : 200,
        ],
      ];
      for (const [who, headers, status] of callers) {
        const response = await p.post("/api/" + name, input, headers);
        assert.equal(response.status, status, who);
      }
      const result = await p.agent(["read"]).call(name, input);
      assert.equal(!!result.isError, writes.includes(name));
      assert.deepEqual(await p.stored(), before);
    });
});

test("no tool or address shows or changes what another organization has", async (t) => {
  const p = await prepare(t);
  const before = await p.stored();
  // Anna is in both, and Carla only in the other one.
  const others = [p.a, p.c].map(({ cookie }) => ({
    cookie,
    "x-organization": p.other,
  }));
  for (const who of others)
    for (const [name, { input }] of [
      ...each,
      ["people", { input: { project } }] as const,
    ]) {
      const response = await p.post("/api/" + name, input, who);
      const said = await response.text();
      assert.doesNotMatch(said, /Web|First|Second|Bob|WEB-1"/, name);
      if ("project" in input) assert.equal(response.status, 404, name);
    }
  assert.deepEqual(await p.stored(), before);
  // A project of their own with the same key is another project.
  const own = { type: "createProject", name: "Ours" };
  const [anna = {}, carla = {}] = others;
  const made = await p.post("/api/commit", { project, edits: [own] }, anna);
  assert.equal(made.status, 200);
  const read = await p.post("/api/project", { project }, carla);
  assert.equal((await read.json()).name, "Ours");
  assert.deepEqual(await p.stored(), before);
});

test("every tool can be sent twice, and a write is done once", async (t) => {
  for (const [name, { input }] of each)
    await t.test(name, async (t) => {
      const p = await prepare(t);
      const { call } = p.agent(["read", "write"], { delegated: true });
      const before = await p.stored();
      const first = await call(name, input);
      const after = await p.stored();
      const second = await call(name, input);
      assert(!first.isError && !second.isError);
      assert.deepEqual(await p.stored(), after);
      if (writes.includes(name)) assert.notDeepEqual(after, before);
      else assert.deepEqual(after, before);
      if (name === "markRead")
        assert.deepEqual(second.structuredContent, { updated: 0 });
      else assert.deepEqual(second, first);
    });
});

test("every tool refuses what it does not take, and says so", async (t) => {
  const p = await prepare(t);
  const before = await p.stored();
  const { call } = p.agent(["read", "write"]);
  for (const [name, { input }] of each) {
    const strange = { ...input, strange: 1 };
    const response = await p.post("/api/" + name, strange, {
      cookie: p.a.cookie,
    });
    assert.equal(response.status, 400, name);
    assert.equal((await response.json()).error, "invalid", name);
    const { isError, _meta, content } = await call(name, strange);
    assert(isError, name);
    assert.deepEqual(_meta.kit, { refused: "request" }, name);
    assert.match(content[0].text, /strange/, name);
  }
  const unknown = await call("nothing");
  assert.deepEqual(unknown._meta.error, { code: "missing" });
  assert.deepEqual(await p.stored(), before);
});

test("long lists come in parts", async (t) => {
  const p = await prepare(t);
  const { call } = p.agent(["read", "write"]);
  for (let i = 0; i < 60; i++)
    await call("commit", {
      project: "P" + i,
      edits: [{ type: "createProject", name: "Project" }],
    });
  const found: string[] = [];
  for (let after: number | undefined = 0; after !== undefined;) {
    const { structuredContent } = await call("projects", { after });
    const { projects, next } = structuredContent;
    assert(projects.length <= 30);
    found.push(...projects.map(({ key }: { key: string }) => key));
    after = next;
  }
  assert.equal(found.length, 61);
  assert.equal(new Set(found).size, 61);
  for (const body of ["One", "Two"])
    await call("commit", { project, edits: [{ type: "comment", task, body }] });
  const { structuredContent } = await call("history", {
    project,
    after: 1,
    limit: 1,
  });
  assert.deepEqual(
    structuredContent.items.map((e: { revision: number }) => e.revision),
    [2],
  );
});

test("a search lists tasks without what can be long, and task has the rest", async (t) => {
  const p = await prepare(t);
  const { call } = p.agent(["read", "write"]);
  const long = {
    description: "Long ".repeat(1000),
    checklist: [{ title: "Step", done: true }],
    links: ["https://example.com/" + "a".repeat(1000)],
    references: ["kitref.v1." + "a".repeat(1000)],
  };
  await call("commit", {
    project,
    edits: [
      { type: "update", task, fields: { ...long, labels: ["Paid"] } },
      { type: "comment", task, body: "Long ".repeat(1000) },
    ],
  });
  const found = await call("search", { filter: { text: "long" } });
  assert(found.content[0].text.length < 1000, found.content[0].text);
  const [listed] = found.structuredContent.items;
  const whole = (await call("task", { project, task })).structuredContent.task;
  assert.deepEqual(part(whole, long), long);
  assert.equal(whole.comments.length, 2);
  const { comments: _, ...rest } = whole;
  for (const name of Object.keys(long)) delete rest[name];
  assert.deepEqual(listed, rest);
});

test("every tool says in its contract what it does", async (t) => {
  const p = await prepare(t);
  const { rpc, call } = p.agent(["read", "write"]);
  const { tools }: { tools: ToolLike[] } = await rpc("tools/list");
  assert.deepEqual(
    tools.map(({ name }) => name).sort(),
    Object.keys(examples).sort(),
  );
  for (const tool of tools) {
    const contract = contractOf(tool);
    assert.equal(contract?.reads, !writes.includes(tool.name as ToolName));
  }
  const reader = await p.agent(["read"]).rpc("tools/list");
  assert.deepEqual(
    reader.tools,
    tools.filter(({ name }) => !writes.includes(name as ToolName)),
  );
  const home = await call("projects");
  const [item] = itemsOf(home._meta);
  assert(item);
  assert.deepEqual(
    [item.id, item.title, item.type],
    [project, "Web", "project"],
  );
  const opened = await call(item.open.tool, item.open.arguments);
  assert.equal(opened.structuredContent.name, "Web");
});

test("what an agent did is reported once, with IDs and without words", async (t) => {
  const trace = "0b0e4d8e-2f0a-4a53-9a53-1f6f5a3b2c1d";
  for (const [name, { input, about }] of each)
    await t.test(name, async (t) => {
      const p = await prepare(t);
      const { actions } = p.people;
      assert.equal(actions.length, 0, "Bob is a person");
      const ways = [
        async (headers: Record<string, string>, body: object) =>
          p.post("/api/" + name, body, { ...headers, "x-kit-trace": trace }),
        async (headers: Record<string, string>, body: object) => {
          const params = { name, arguments: body };
          const message = {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params,
          };
          return p.post("/mcp", message, { ...headers, "x-kit-trace": trace });
        },
      ];
      const reader = p.agent(["read"]).headers;
      const { headers } = p.agent(["read", "write"]);
      const expect = (outcome: string, item: string | undefined) => {
        const done = actions.splice(0);
        assert((done[0]?.ms ?? -1) >= 0);
        const { a, org: organization } = p;
        assert.deepEqual(
          done.map((one) => ({ ...one, ms: 0 })),
          [
            {
              action: name,
              outcome,
              item,
              trace,
              ms: 0,
              person: a.id,
              organization,
            },
          ],
        );
      };
      for (const send of ways) {
        await send(headers, input);
        expect("ok", about);
        await send(headers, { project: "Our plan", task: "Buy Acme" });
        expect("refused", undefined);
        await send(reader, input);
        expect(writes.includes(name) ? "refused" : "ok", about);
      }
      const { call } = p.people;
      p.people.call = async () => {
        throw Error("Away");
      };
      for (const send of ways) {
        await send(headers, input);
        expect("failed", about);
      }
      p.people.call = call;
      await p.post("/api/" + name, input, { cookie: p.a.cookie });
      assert.equal(actions.length, 0, "Anna is a person");
    });
});
