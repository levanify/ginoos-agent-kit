import test from "node:test";
import assert from "node:assert/strict";
import { pretendPeople } from "@agent-access/client/testing";
import { application } from "../dist/http.js";
import { Kanban } from "../dist/index.js";
const origin = "http://localhost:4600";
function setup(t) {
  const people = pretendPeople({
    origin,
    resource: origin + "/mcp",
    scopes: ["read", "write"],
  });
  const org = people.organization("Team"),
    other = people.organization("Other");
  const a = people.person("Anna", org, other),
    b = people.person("Bob", org),
    c = people.person("Carla", other);
  const db = new Kanban();
  t.after(() => db.close());
  const app = application(db, people, origin);
  const post = (path, data = {}, headers = {}) =>
    app.request(origin + path, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-organization": org,
        ...headers,
      },
      body: JSON.stringify(data),
    });
  return { people, org, other, a, b, c, post };
}
const project = "WEB";
const create = (assignee) => ({
  project,
  edits: [
    { type: "createProject", name: "Web" },
    { type: "create", fields: { title: "First", assignee } },
  ],
});
test("Agent Access directory, cross-org rejection and removal", async (t) => {
  const { people, org, a, b, c, post } = setup(t);
  const commit = "/api/commit";
  assert.equal((await post(commit, create(b.id))).status, 401);
  assert.equal(
    (await post(commit, create(b.id), { cookie: c.cookie })).status,
    403,
  );
  assert.equal(
    (
      await post(commit, create(b.id), {
        cookie: a.cookie,
        origin: "https://elsewhere.test",
      })
    ).status,
    403,
  );
  assert.equal(
    (await post(commit, create(c.id), { cookie: a.cookie })).status,
    400,
  );
  assert.equal(
    (await post(commit, create(b.id), { cookie: a.cookie })).status,
    200,
  );
  assert.equal(
    (
      await (
        await post(
          "/api/search",
          { filter: { assignee: b.id } },
          { cookie: b.cookie },
        )
      ).json()
    )[0].id,
    "WEB-1",
  );
  people.leave(b.id, org);
  assert.equal(
    (await post("/api/project", { project }, { cookie: b.cookie })).status,
    403,
  );
  assert.equal(
    (
      await post(
        commit,
        {
          project,
          edits: [
            { type: "create", fields: { title: "Next", assignee: b.id } },
          ],
        },
        { cookie: a.cookie },
      )
    ).status,
    400,
  );
});
test("MCP and HTTP respect agent scopes and organization, record attribution", async (t) => {
  const { people, org, other, a, b, post } = setup(t);
  const headers = (scopes) => ({
    authorization:
      "Bearer " +
      people.allow(a.id, { organization: org, scopes, name: "Planner" }),
    accept: "application/json, text/event-stream",
  });
  const read = headers(["read"]),
    write = headers(["read", "write"]);
  assert.equal(
    (await post("/api/workspace", {}, { ...read, "x-organization": other }))
      .status,
    403,
  );
  assert.equal((await post("/api/commit", create(b.id), read)).status, 403);
  const rpc = async (method, params, h) =>
    (await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, h)).json();
  const list = await rpc("tools/list", {}, read);
  assert.ok(
    list.result.tools.some((t) => t.name === "workspace") &&
      !list.result.tools.some((t) => t.name === "commit"),
  );
  const result = await rpc(
    "tools/call",
    { name: "commit", arguments: create(b.id) },
    write,
  );
  assert.equal(
    JSON.parse(result.result.content[0].text).author.agent.name,
    "Planner",
  );
  const response = await post("/api/project", { project }, read);
  assert.equal((await response.json()).tasks[0].assignee, b.id);
});

test("delegated MCP publishes scoped actions, rejects blind writes, supports private references and a project panel", async (t) => {
  const { people, org, a, b, post } = setup(t);
  const agent = people.agent.bind(people);
  people.agent = async (req) => {
    const who = await agent(req);
    return who instanceof Response ? who : { ...who, kit: { personal: false } };
  };
  const headers = {
    authorization:
      "Bearer " +
      people.allow(a.id, {
        organization: org,
        scopes: ["read", "write"],
        name: "Project agent",
      }),
    accept: "application/json, text/event-stream",
  };
  const rpc = async (method, params = {}) =>
    (
      await (
        await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, headers)
      ).json()
    ).result;
  const call = (name, args) => rpc("tools/call", { name, arguments: args });
  const { tools } = await rpc("tools/list");
  assert(
    tools.every((t) => t._meta.kit.v === 1 && t._meta.kit.actionVersion === 1),
  );
  assert.deepEqual(tools.find((t) => t.name === "commit")._meta.kit.requires, [
    "expectedRevision",
    "requestId",
  ]);
  const naive = create(b.id);
  assert((await call("commit", naive)).isError);
  const cmd = { ...naive, expectedRevision: 0, requestId: "op1" };
  const id = "kitref.v1." + "a".repeat(50);
  cmd.edits[1].fields.references = [id];
  const first = await call("commit", cmd);
  assert(!first.isError, JSON.stringify(first.content));
  assert.deepEqual(await call("commit", cmd), first);
  assert(
    (await call("commit", { ...cmd, edits: cmd.edits.slice(0, 1) })).isError,
  );
  const task = await call("task", { project, task: "WEB-1" });
  assert.deepEqual(task.structuredContent.task.references, [id]);
  const list = await call("projects", { text: "web" });
  assert.equal(list._meta.kit.items[0].id, "WEB");
  assert(!JSON.stringify(list).includes(id));
  const { uri } = (await rpc("resources/list")).resources[0];
  assert.equal(
    uri,
    tools.find((t) => t.name === "project")._meta.ui.resourceUri,
  );
  assert.match(
    (await rpc("resources/read", { uri })).contents[0].text,
    /ui\/initialize/,
  );
});

test("member pages beyond one thousand can be assigned", async (t) => {
  const { people, org, a, post } = setup(t);
  let last;
  for (let i = 0; i < 1002; i++) last = people.person("Teammate " + i, org);
  const response = await post("/api/commit", create(last.id), {
    cookie: a.cookie,
  });
  assert.equal(response.status, 200, await response.text());
});
