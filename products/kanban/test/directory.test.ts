import assert from "node:assert/strict";
import test from "node:test";
import { create, project, setup } from "./support.ts";

const commit = "/api/commit";
const edits = (...edits: object[]) => ({ project, edits });
const update = (assignee: string) =>
  edits({ type: "update", task: "WEB-1", fields: { assignee } });
const comment = edits({ type: "comment", task: "WEB-1", body: "Look" });

test("listing tools asks nobody, and an edit asks once about the people in it", async (t) => {
  const { people, org, a, b, agent, asked } = await setup(t);
  for (let i = 0; i < 2500; i++) people.person("Teammate " + i, org);
  const { rpc, call } = agent(["read", "write"]);
  await rpc("tools/list");
  await rpc("resources/list");
  assert.deepEqual(asked, []);
  const me = `member:${org}:${a.id}`,
    bob = `member:${org}:${b.id}`;
  for (const [name, args, about] of [
    ["commit", create(null), [me]],
    ["commit", update(b.id), [me, bob]],
    ["commit", comment, [me, bob]],
    ["project", { project }, [me]],
    ["search", { project }, [me]],
  ] as const) {
    asked.length = 0;
    const result = await call(name, args);
    assert(!result.isError, JSON.stringify(result.content));
    assert.deepEqual(asked, [{ principals: about }], name);
  }
});

test("the largest change asks about everybody in it in two questions", async (t) => {
  const { people, org, a, post, asked } = await setup(t);
  const team = Array.from({ length: 200 }, (_, i) =>
    people.person("Teammate " + i, org),
  );
  const half = (start: number) => team.slice(start, start + 100);
  for (const [i, { cookie }] of half(0).entries()) {
    const { id } = team[100 + i] ?? a;
    const task = { type: "create", fields: { title: "Task", assignee: id } };
    const start = { type: "createProject", name: "Web" };
    const sent = edits(...(i ? [] : [start]), task);
    assert.equal((await post(commit, sent, { cookie })).status, 200);
  }
  asked.length = 0;
  const all = half(0).map((_, i) => ({
    type: "comment",
    task: "WEB-" + (i + 1),
    body: "Look",
  }));
  const response = await post(commit, edits(...all), { cookie: a.cookie });
  assert.equal(response.status, 200, await response.text());
  assert.deepEqual(
    asked.map(({ principals }) => principals.length),
    [200, 1],
  );
});

test("who left is refused at once, even while their identity is remembered", async (t) => {
  const { people, org, b, post } = await setup(t);
  const remembered = await people.identity(b.id);
  people.who = async () => remembered;
  const workspace = () => post("/api/workspace");
  assert.equal((await workspace()).status, 200);
  people.leave(b.id, org);
  for (const [path, body] of [
    ["/api/workspace", {}],
    ["/api/members", {}],
    ["/api/projects", {}],
    ["/api/inbox", {}],
    [commit, create(null)],
  ] as const)
    assert.equal((await post(path, body)).status, 403, path);
  people.join(b.id, org);
  assert.equal((await workspace()).status, 200);
});

test("people are told of their tasks unless they left", async (t) => {
  const { people, org, a, b, post } = await setup(t);
  const c = people.person("Cleo", org);
  const send = async (cookie: string, body: object) =>
    assert.equal((await post(commit, body, { cookie })).status, 200);
  const inbox = async (cookie: string) => {
    const notices = await (await post("/api/inbox", {}, { cookie })).json();
    return notices.map((n: { reason: string }) => n.reason);
  };
  await send(a.cookie, create(b.id));
  await send(c.cookie, comment);
  assert.deepEqual(await inbox(a.cookie), ["comment"]);
  assert.deepEqual(await inbox(b.cookie), ["comment", "assigned"]);
  people.leave(b.id, org);
  await send(c.cookie, comment);
  people.join(b.id, org);
  assert.deepEqual(await inbox(a.cookie), ["comment", "comment"]);
  assert.deepEqual(await inbox(b.cookie), ["comment", "assigned"]);
});

test("a task that gets another assignee during the question still tells them", async (t) => {
  const { people, org, a, b, post } = await setup(t);
  const c = people.person("Cleo", org);
  const as = ({ cookie }: { cookie: string }) => ({ cookie });
  await post(commit, create(b.id), as(a));
  const call = people.call;
  people.call = (async (operation: "members", input) => {
    people.call = call;
    const answer = await people.call(operation, input as never);
    assert.equal((await post(commit, update(c.id), as(b))).status, 200);
    return answer;
  }) as typeof people.call;
  assert.equal((await post(commit, comment, as(a))).status, 200);
  const inbox = await (await post("/api/inbox", {}, as(c))).json();
  assert.deepEqual(
    inbox.map((n: { reason: string }) => n.reason),
    ["comment", "assigned"],
  );
});

test("a name in place of an ID is refused with what to do", async (t) => {
  const { a, post } = await setup(t);
  await post(commit, create(null), { cookie: a.cookie });
  for (const assignee of ["Ben Lee", "ben@example.com", "x:y", "Zoë"]) {
    const response = await post(commit, update(assignee), { cookie: a.cookie });
    assert.equal(response.status, 400, assignee);
    assert.match((await response.json()).message, /current member/);
  }
});

test("everybody in a large organization can be found by name", async (t) => {
  const { people, org, agent, asked } = await setup(t);
  for (let i = 0; i < 2500; i++)
    people.person("Teammate " + String(i).padStart(4, "0"), org);
  const { call } = agent(["read"]);
  const members = async (args: object) =>
    (await call("members", args)).structuredContent;
  const last = await members({ text: "teammate 2499" });
  assert.equal(last.members.length, 1);
  assert.deepEqual([last.partial, last.next], [false, undefined]);
  const found = new Set<string>();
  for (let after: number | undefined = 0; after !== undefined;) {
    const page = await members({ after });
    for (const { id } of page.members) found.add(id);
    after = page.next;
  }
  assert.equal(found.size, 2502);
  asked.length = 0;
  const { structuredContent: workspace } = await call("workspace");
  assert.equal(workspace.members.length, 1000);
  assert.equal(workspace.directoryPartial, true);
  assert.equal(asked.length, 1);
});

test("a directory that ignores the offset gives a partial answer", async (t) => {
  const { people, org, a, post } = await setup(t);
  for (let i = 0; i < 1500; i++) people.person("Teammate " + i, org);
  const call = people.call;
  people.call = ((operation: "members", input: { principals: [] }) =>
    call(operation, { principals: input.principals })) as typeof people.call;
  const response = await post(
    "/api/members",
    { text: "nobody" },
    { cookie: a.cookie },
  );
  assert.deepEqual(await response.json(), { members: [], partial: true });
});
