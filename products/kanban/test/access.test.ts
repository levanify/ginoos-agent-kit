import assert from "node:assert/strict";
import test from "node:test";
import { create, project, setup } from "./support.ts";

const commit = "/api/commit";

test("only current members get in, and only current members are assigned", async (t) => {
  const { people, org, a, b, c, post } = await setup(t);
  const status = async (...request: Parameters<typeof post>) =>
    (await post(...request)).status;
  assert.equal(await status(commit, create(b.id)), 401);
  assert.equal(await status(commit, create(b.id), { cookie: c.cookie }), 403);
  assert.equal(
    await status(commit, create(b.id), {
      cookie: a.cookie,
      origin: "https://elsewhere.test",
    }),
    403,
  );
  assert.equal(await status(commit, create(c.id), { cookie: a.cookie }), 400);
  assert.equal(await status(commit, create(b.id), { cookie: a.cookie }), 200);
  const found = await post(
    "/api/search",
    { filter: { assignee: b.id } },
    { cookie: b.cookie },
  );
  assert.equal((await found.json())[0].id, "WEB-1");
  people.leave(b.id, org);
  assert.equal(
    await status("/api/project", { project }, { cookie: b.cookie }),
    403,
  );
  const next = [{ type: "create", fields: { title: "Next", assignee: b.id } }];
  assert.equal(
    await status(commit, { project, edits: next }, { cookie: a.cookie }),
    400,
  );
});

test("agents keep to their scopes and organization, and changes carry their name", async (t) => {
  const { other, b, post, agent } = await setup(t);
  const read = agent(["read"]),
    write = agent(["read", "write"]);
  const elsewhere = { ...read.headers, "x-organization": other };
  assert.equal((await post("/api/workspace", {}, elsewhere)).status, 403);
  assert.equal((await post(commit, create(b.id), read.headers)).status, 403);
  const { tools } = await read.rpc("tools/list");
  const names = tools.map((tool: { name: string }) => tool.name);
  assert(names.includes("workspace"));
  assert(!names.includes("commit") && !names.includes("markRead"));
  const result = await write.call("commit", create(b.id));
  assert.equal(result.structuredContent.author.agent.name, "Planner");
  const response = await post("/api/project", { project }, read.headers);
  assert.equal((await response.json()).tasks[0].assignee, b.id);
});

test("Kit gets contracts, private references and a panel, and cannot write blindly", async (t) => {
  const { b, agent } = await setup(t);
  const { rpc, call } = agent(["read", "write"], { delegated: true });
  const { tools } = await rpc("tools/list");
  const naive = create(b.id);
  assert((await call("commit", naive)).isError);
  const id = "kitref.v1." + "a".repeat(50);
  const [start, task] = naive.edits;
  const cmd = {
    project,
    expectedRevision: 0,
    requestId: "op1",
    edits: [start, { ...task, fields: { ...task?.fields, references: [id] } }],
  };
  const first = await call("commit", cmd);
  assert(!first.isError, JSON.stringify(first.content));
  assert.deepEqual(await call("commit", cmd), first);
  assert((await call("commit", { ...cmd, edits: [start] })).isError);
  const found = await call("task", { project, task: "WEB-1" });
  assert.deepEqual(found.structuredContent.task.references, [id]);
  const list = await call("projects", { text: "web" });
  assert.equal(list._meta.kit.items[0].id, "WEB");
  assert(!JSON.stringify(list).includes(id));
  const { uri } = (await rpc("resources/list")).resources[0];
  const shown = tools.find((tool: { name: string }) => tool.name === "project");
  assert.equal(uri, shown._meta.ui.resourceUri);
  const { contents } = await rpc("resources/read", { uri });
  assert.match(contents[0].text, /ui\/initialize/);
});

test("somebody beyond the first thousand can be assigned", async (t) => {
  const { people, org, a, post } = await setup(t);
  for (let i = 0; i < 1001; i++) people.person("Teammate " + i, org);
  const last = people.person("Zoe", org);
  const response = await post(commit, create(last.id), { cookie: a.cookie });
  assert.equal(response.status, 200, await response.text());
});

test("who is said to be a member, or an agent of it, has to be one", async (t) => {
  const { people, org, other, a, post } = await setup(t);
  const anna = await people.identity(a.id);
  assert(anna);
  const status = async (headers = {}) =>
    (await post("/api/workspace", {}, headers)).status;
  people.who = async () => anna;
  assert.equal(await status(), 200);
  people.who = async () => ({ ...anna, principals: [`person:${a.id}`] });
  assert.equal(await status(), 403);
  // Its person is in both organizations, and it only works in the first.
  people.agent = async () => ({
    ...anna,
    agent: { id: "con", name: "Planner" },
    scopes: ["read"],
    organization: org,
  });
  const authorization = "Bearer token";
  assert.equal(await status({ authorization }), 200);
  const elsewhere = { authorization, "x-organization": other };
  assert.equal(await status(elsewhere), 403);
});

test("an outage of Agent Access is named, and nothing is changed", async (t) => {
  const { people, a, post, agent } = await setup(t);
  const { call, headers } = agent(["read", "write"]);
  const cookie = { cookie: a.cookie };
  assert.equal((await post("/api/commit", create(a.id), cookie)).status, 200);
  const edits = [{ type: "configure", name: "Changed" }];
  const says = /^Agent Access cannot be reached, so nothing was changed[.]/;
  people.away = true;
  for (const who of [cookie, headers]) {
    const answer = await post("/api/commit", { project, edits }, who);
    assert.equal(answer.status, 502);
    assert.match((await answer.json()).message, says);
  }
  // An agent is remembered for a while, so its call can come further.
  people.away = false;
  const directory = people.call;
  people.call = ((...question: Parameters<typeof directory>) => {
    people.away = true;
    return directory(...question);
  }) as typeof directory;
  const { isError, content, _meta } = await call("commit", { project, edits });
  assert(isError);
  assert.match(JSON.parse(content[0].text).message, says);
  assert.deepEqual(_meta, { kit: {}, error: { code: "upstream" } });
  people.call = directory;
  people.away = false;
  const read = await post("/api/project", { project }, cookie);
  assert.equal((await read.json()).name, "Web");
});
