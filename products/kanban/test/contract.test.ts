import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { setup } from "./support.ts";

const file = (path: string) => new URL("../" + path, import.meta.url);
const text = (path: string) => readFileSync(file(path), "utf8");

/**
 * Agents and Agent Kit depend on these names, inputs and contracts. Adding a tool or an optional input
 * is safe. Anything else breaks somebody who has the old list.
 */
test("the tools that are released stay as they are", async (t) => {
  const { tools } = await setup(t).agent(["read", "write"]).rpc("tools/list");
  for (const { _meta } of tools)
    if (_meta.ui) _meta.ui.resourceUri = "ui://agent-kanban/project-….html";
  const released = "test/released/tools.json";
  if (process.env.UPDATE_TOOLS)
    writeFileSync(file(released), JSON.stringify(tools, null, 2) + "\n");
  assert.deepEqual(
    tools,
    JSON.parse(text(released)),
    "If the change is meant, run `UPDATE_TOOLS=1 pnpm test` and look at the difference.",
  );
});

test("the guide has every tool and the server has the version of the package", async (t) => {
  const { rpc } = setup(t).agent(["read", "write"]);
  const guide = text("docs/api.md");
  for (const { name } of (await rpc("tools/list")).tools)
    assert(guide.includes(`| ${name} |`), `Add ${name} to docs/api.md`);
  const { serverInfo } = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "Test", version: "1" },
  });
  assert.equal(serverInfo.version, JSON.parse(text("package.json")).version);
});

test("an agent that may only read cannot write in any way", async (t) => {
  const { post, agent } = setup(t);
  const { rpc, call, headers } = agent(["read"]);
  const writes = (await agent(["read", "write"]).rpc("tools/list")).tools
    .filter((tool: { annotations: { readOnlyHint: boolean } }) => {
      return !tool.annotations.readOnlyHint;
    })
    .map((tool: { name: string }) => tool.name);
  assert(writes.includes("commit"));
  const { tools } = await rpc("tools/list");
  assert(!tools.some((x: { name: string }) => writes.includes(x.name)));
  assert((await call("markRead", { through: 1 })).isError);
  const response = await post("/api/markRead", { through: 1 }, headers);
  assert.equal(response.status, 403);
});
