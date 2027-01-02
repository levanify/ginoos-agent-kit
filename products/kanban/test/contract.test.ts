import assert from "node:assert/strict";
import { checkContract } from "@miso-agent-stack/product/check";
import { test } from "vitest";
import { Conflict, Forbidden, Invalid, Missing, Unreachable } from "../src/refusals.ts";
import { setup } from "./support.ts";

/**
 * Agents and Miso Agent Stack depend on the names, inputs and contracts of what is released. If a change is
 * meant, raise its `actionVersion` and run `UPDATE_CONTRACT=1 pnpm test`.
 */
test("the tools that are released keep working in Miso Agent Stack", async () => {
  const { rpc } = (await setup()).agent(["read", "write"]);
  const { tools } = await rpc("tools/list");
  const { resources } = await rpc("resources/list");
  checkContract("test/released/contract.json", { tools, resources });
});

test("a refusal keeps its code and status, because agents and programs act on them", () => {
  const codes = [Invalid, Forbidden, Missing, Conflict, Unreachable]
    .map((One) => new One({ message: "No" }))
    .map((one) => [one.code, one.status]);
  assert.deepEqual(Object.fromEntries(codes), {
    ...{ invalid: 400, forbidden: 403, missing: 404, conflict: 409, upstream: 502 },
  });
});

test("an agent that may only read cannot write in any way", async () => {
  const { post, agent } = await setup();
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
