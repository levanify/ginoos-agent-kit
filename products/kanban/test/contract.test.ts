import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkContract } from "@agent-kit/product/check";
import { test } from "vitest";
import { setup } from "./support.ts";

const file = (path: string) => new URL("../" + path, import.meta.url);
const text = (path: string) => readFileSync(file(path), "utf8");

/**
 * Agents and Agent Kit depend on the names, inputs and contracts of what is released. If a change is
 * meant, raise its `actionVersion` and run `UPDATE_CONTRACT=1 pnpm test`.
 */
test("the tools that are released keep working in Agent Kit", async (t) => {
  const { rpc } = (await setup(t)).agent(["read", "write"]);
  const { tools } = await rpc("tools/list");
  const { resources } = await rpc("resources/list");
  checkContract("test/released/contract.json", { tools, resources });
});

test("the guide has every tool and the server has the version of the package", async (t) => {
  const { rpc } = (await setup(t)).agent(["read", "write"]);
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
  const { post, agent } = await setup(t);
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
