/** What the outside hears when nobody knows whether a change was saved. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Effect } from "effect";
import {
  action,
  actionRoutes,
  type Done,
  httpApp,
  mcpRoute,
  product,
  undescribed,
  webHandler,
} from "../src/effect/index.ts";
import { callTool } from "../src/effect/testing.ts";

test("after a mistake of ours nobody is told that nothing was changed", async () => {
  let saved = 0;
  const about = { description: "x", input: {}, answer: undescribed, errors: [] };
  const run = () =>
    Effect.andThen(
      Effect.sync(() => void saved++),
      Effect.die("a bug after it was saved"),
    );
  const outcomes: unknown[] = [];
  const saves = product({
    ...{ name: "agent-saves", version: "1" },
    actions: [
      action({ ...about, name: "save", path: "/save", scope: "write", run }),
      action({ ...about, name: "look", path: "/look", scope: "read", run }),
    ],
  });
  const entered = {
    ...{ scopes: ["read", "write"], services: Context.empty() },
    record: ({ action, outcome }: Done) => Effect.sync(() => outcomes.push([action, outcome])),
  };
  const door = { by: () => Effect.succeed(entered) };
  const http = httpApp({
    routes: [mcpRoute(saves, door), ...actionRoutes(saves, { path: "", ...door })],
  });
  const handle = await Effect.runPromise(webHandler(http));
  const body = await (await handle(new Request("http://x/save", { method: "POST" }))).text();
  const tool = await callTool({ handle, headers: {} }, "save", {});
  const look = await callTool({ handle, headers: {} }, "look", {});
  assert.equal(saved, 3);
  for (const said of [body, JSON.stringify(tool), JSON.stringify(look)]) {
    assert.doesNotMatch(said, /nothing was/);
    assert.match(said, /not known whether anything was saved/);
  }
  // Kit and the panels read this. What only reads is in no doubt.
  assert.deepEqual(tool._meta, { kit: { unconfirmed: true } });
  assert.equal(look._meta, undefined);
  assert.deepEqual(outcomes, [
    ["save", "unconfirmed"],
    ["save", "unconfirmed"],
    ["look", "failed"],
  ]);
});
