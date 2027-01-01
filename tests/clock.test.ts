/** How long Kit waits. The clock stands still until the test moves it. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Layer, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import { gateway } from "./gateway.ts";
import { AGENT, editBase, type Handler, kit, listBases, product, reply, text } from "./support.ts";

const never = () => new Promise<Response>(() => {});
/** Kit with a clock of its own, and one request to it. */
async function still(t: TestContext, services: Record<string, Handler>) {
  const { env, reported } = await kit(t, services);
  const clock = ManagedRuntime.make(TestClock.layer());
  t.after(() => clock.dispose());
  const context = await clock.context();
  const logs: { outcome: string; reason?: string }[] = [];
  const { fetch, recorded } = gateway(
    env,
    (entry) => logs.push(entry),
    Layer.succeedContext(context),
  );
  const send = (message: object) => {
    const begun = { isOver: false };
    const answer = fetch(
      new Request(`${env.KIT_ORIGIN}/mcp`, {
        method: "POST",
        headers: AGENT,
        body: JSON.stringify(message),
      }),
    ).then((response) => {
      begun.isOver = true;
      return response.json();
    });
    return Object.assign(begun, { answer });
  };
  const ask = (method: string, params: object) => send({ jsonrpc: "2.0", id: 1, method, params });
  /** Moves the clock once `isReady`. */
  const pass = async (seconds: number, isReady: () => boolean) => {
    for (let i = 0; i < 400 && !isReady(); i++) await pause(25);
    assert.ok(isReady(), "It did not come to that");
    // oxlint-disable-next-line kit/no-real-wait -- between the request that a product got and the timer for it there is nothing to see
    await pause(250);
    await clock.runPromise(TestClock.adjust(`${seconds} seconds`));
    // oxlint-disable-next-line kit/no-real-wait -- that nothing came of it can only be seen after a while
    await pause(100);
  };
  return { ask, send, pass, logs, recorded, reported };
}

test("A write that hangs is given up after 24 seconds, called unconfirmed and not sent again", async (t) => {
  let sent = 0;
  const { ask, pass, logs, recorded, reported } = await still(t, {
    tables: product([editBase], () => {
      sent++;
      return never();
    }),
  });
  const call = ask("tools/call", { name: "tables_edit_base", arguments: {} });
  await pass(23, () => sent === 1);
  assert.deepEqual([call.isOver, sent], [false, 1]);
  await pass(1, () => true);
  const { result } = await call.answer;
  assert.equal(result._meta.kit.unconfirmed, true);
  assert.match(result.content[0].text, /^Tables did not confirm this, so nobody knows/);
  assert.equal(sent, 1);
  assert.deepEqual(
    logs.map(({ outcome, reason }) => [outcome, reason]),
    [["unconfirmed", "TimeoutError"]],
  );
  await recorded();
  assert.deepEqual(
    (await reported()).map(({ outcome }) => outcome),
    ["unconfirmed"],
  );
});

test("Looking around waits five seconds for a product that hangs, and shows the others", async (t) => {
  const others = product([listBases], () => reply(text("{}")));
  let asked = 0;
  const stuck = () => {
    asked++;
    return never();
  };
  const { ask, pass } = await still(t, { stuck, tables: others });
  const list = ask("tools/list", {});
  await pass(4.9, () => asked === 1);
  assert.equal(list.isOver, false);
  await pass(0.1, () => true);
  const { result } = await list.answer;
  assert.deepEqual(
    result.tools.map(({ name }: { name: string }) => name),
    ["kit_home", "tables_list_bases"],
  );
  assert.equal(result._meta.partial, true);
});

test("A call whose product cannot even list its tools did nothing, and says so after five seconds", async (t) => {
  let asked = 0;
  const { ask, pass, logs } = await still(t, {
    tables: () => {
      asked++;
      return never();
    },
  });
  const call = ask("tools/call", { name: "tables_edit_base", arguments: {} });
  await pass(5, () => asked === 1);
  const { result } = await call.answer;
  assert.match(
    result.content[0].text,
    /^Kit could not reach Tables just now, so this call did nothing/,
  );
  assert.deepEqual(
    logs.map(({ outcome, reason }) => [outcome, reason]),
    [["failed", "TimeoutError"]],
  );
});

test("One request gets 26 seconds, however many calls it holds", async (t) => {
  let sent = 0;
  const { send, pass, logs } = await still(t, {
    tables: product([editBase], () => {
      sent++;
      return never();
    }),
  });
  const params = { name: "tables_edit_base", arguments: {} };
  // Four at a time, so the fifth begins when the others are given up.
  const calls = send(
    [1, 2, 3, 4, 5].map((id) => ({ jsonrpc: "2.0", id, method: "tools/call", params })),
  );
  await pass(24, () => sent === 4);
  await pass(1.9, () => sent === 5);
  assert.equal(calls.isOver, false);
  await pass(0.1, () => true);
  assert.equal((await calls.answer).length, 5);
  assert.deepEqual(new Set(logs.map(({ outcome }) => outcome)), new Set(["unconfirmed"]));
});
