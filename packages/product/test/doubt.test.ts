/** What the outside hears when nobody knows whether a change was saved. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Effect, Logger, References, Schema } from "effect";
import {
  action,
  actionRoutes,
  type Done,
  httpApp,
  mcpRoute,
  product,
  type Refusal,
  type Refusals,
  refusal,
  route,
  undescribed,
  webHandler,
} from "../src/effect/index.ts";
import { askMcp, callTool } from "../src/effect/testing.ts";

test("after a mistake of ours nobody is told that nothing was changed", async () => {
  let saved = 0;
  const about = { description: "x", input: {}, answer: undescribed, errors: [] };
  const run = () =>
    Effect.andThen(
      Effect.sync(() => {
        saved++;
      }),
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
    ["save", "failed"],
    ["save", "failed"],
    ["look", "failed"],
  ]);
});

const TRACE = "0a1b2c3d-2222-4333-8444-555555555555";
/** A product whose action, route and instructions have a mistake, and what the log has. */
async function mistaken(refusals: Partial<Refusals> = {}) {
  const lines: { readonly text: string; readonly about: Readonly<Record<string, unknown>> }[] = [];
  const logger = Logger.make(({ message, fiber }) => {
    const about = fiber.getRef(References.CurrentLogAnnotations);
    lines.push({ text: [message].flat().join(" "), about });
  });
  const bug = Effect.suspend(() => Effect.die(new Error("the words of somebody")));
  const about = { description: "x", input: {}, answer: undescribed, errors: [], run: () => bug };
  const made = product({
    ...{ name: "agent-mistakes", version: "1", instructions: bug, refusals },
    actions: [action({ ...about, name: "save", path: "/save", scope: "write" })],
  });
  const door = { by: () => Effect.succeed({ scopes: ["write"], services: Context.empty() }) };
  const routes = [
    mcpRoute(made, door),
    ...actionRoutes(made, { path: "", ...door }),
    route("GET", "/page", () => bug),
  ];
  const app = httpApp({ routes, refusals: made.refusals });
  const layer = Logger.layer([logger]);
  const handle = await Effect.runPromise(Effect.provide(webHandler(app), layer));
  return { handle, lines };
}

test("who hears of a mistake of ours can quote it, and the log has the same reference", async () => {
  const { handle, lines } = await mistaken();
  const post = { method: "POST" };
  const said = [
    await (await handle(new Request("http://x/save", post))).text(),
    await (await handle(new Request("http://x/page"))).text(),
    JSON.stringify(await callTool({ handle, headers: {} }, "save", {})),
    JSON.stringify(await askMcp({ handle, headers: {} }, "initialize", { protocolVersion: "x" })),
  ];
  assert.equal(lines.length, said.length);
  for (const [at, text] of said.entries()) {
    const reference = String(lines[at]?.about.reference);
    assert.match(reference, /^[0-9a-f]{8}$/);
    assert.ok(text.includes(reference), `${text} has no ${reference}`);
    assert.doesNotMatch(text, /\{reference\}|somebody"/);
  }
  assert.equal(new Set(lines.map(({ about }) => about.reference)).size, said.length);
});

test("in a call from Miso Agent Stack the reference begins its trace, and every line of the log has that", async () => {
  const { handle, lines } = await mistaken();
  const headers = { "x-kit-trace": TRACE };
  const answer = await handle(new Request("http://x/save", { method: "POST", headers }));
  assert.match(await answer.text(), /quote 0a1b2c3d\./);
  assert.deepEqual(
    lines.map(({ about }) => about),
    [{ trace: TRACE, reference: "0a1b2c3d" }],
  );
});

test("a product with words of its own says them as they are, and with the reference where it wants it", async () => {
  class Broken extends refusal<Broken>()("Broken", { status: 500, code: "internal" }) {}
  const plain = new Broken({ message: "Request failed" });
  const seen: unknown[] = [];
  const json = (no: Refusal) => {
    seen.push(no);
    return { code: no.code, said: no.message };
  };
  const ask = async (broken: Refusal, path = "/save") => {
    const { handle, lines } = await mistaken({ broken, json });
    const method = path === "/save" ? "POST" : "GET";
    const answer = await handle(new Request(`http://x${path}`, { method }));
    return [answer.status, await answer.json(), lines[0]?.about.reference];
  };
  const [status, body] = await ask(plain);
  assert.deepEqual([status, body], [500, { code: "internal", said: "Request failed" }]);
  // Some compare it.
  assert.equal(seen[0], plain);
  const quoted = new Broken({ message: "It broke. Quote {reference}." });
  for (const path of ["/save", "/page"]) {
    const [status, body, reference] = await ask(quoted, path);
    const said = { code: "internal", said: `It broke. Quote ${reference}.` };
    assert.deepEqual([status, body], [500, said]);
    assert.ok(Schema.is(Broken)(seen.at(-1)));
  }
  assert.equal(quoted.message, "It broke. Quote {reference}.");
});

test("who was cut off hears of no reference, because the log has none", async () => {
  const stopped = action({
    ...{ name: "stopped", path: "/stopped", description: "x", scope: "write", input: {} },
    ...{ answer: undescribed, errors: [], run: () => Effect.interrupt },
  });
  const cut = product({ name: "cut", version: "1", actions: [stopped] });
  const door = { by: () => Effect.succeed({ scopes: ["write"], services: Context.empty() }) };
  const routes = actionRoutes(cut, { path: "", ...door });
  const handle = await Effect.runPromise(webHandler(httpApp({ routes })));
  const answer = await handle(new Request("http://x/stopped", { method: "POST" }));
  const { error } = (await answer.json()) as { error: { message: string } };
  assert.match(error.message, /Look at what is there before you try again\.$/);
});
