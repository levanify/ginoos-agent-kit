/** The failure tests of how a server ends, and of what its log says. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Ending } from "../ending.ts";
import { NotStarted, type Running, started } from "../running.ts";
import type { Act } from "../tap.ts";
import { asked } from "./answer.ts";
import type { Tried } from "./product.ts";
import { changesOf, newText, pause, readsOf, Stage, said, worked } from "./stage.ts";

/** Hosts kill a program ten seconds after they asked it to stop. */
const LONGEST_STOP = 10_000;
/** A program that ignores being asked to stop, and has a child that does too: `spawn(process.execPath, [STUBBORN])`. */
export const STUBBORN = fileURLToPath(
  new URL(`../stubborn${extname(import.meta.url)}`, import.meta.url),
);

/** A connection that somebody opened, and sent half a request. */
async function halfAsked({ port }: Running) {
  const socket = connect(port, "127.0.0.1").on("error", () => {});
  await once(socket, "connect");
  socket.write("POST /mcp HTTP/1.1\r\nHost: local");
  return socket;
}
async function ends(running: Running, when: string) {
  const began = performance.now();
  const how = await Promise.race([running.ended, pause(LONGEST_STOP)]);
  assert(how !== undefined, `${when}: it did not end within ${LONGEST_STOP / 1000} seconds.`);
  const left = running.left();
  assert.deepEqual(left, [], `${when}: it left ${left.length} programs running.`);
  const isOpen = await fetch(running.about.origin).then(
    () => true,
    () => false,
  );
  assert(!isOpen, `${when}: somebody still answers at its address.`);
  return { how, took: performance.now() - began };
}

export async function stop(t: Ending, tried: Tried) {
  const { programs } = tried;
  const [change] = changesOf(tried);
  assert(change, "Name an action that changes something.");
  const stage = await Stage.open(t, tried);
  await stage.learnIdle();
  const [first] = await stage.placesIn(change);
  assert(first, `${change.name} asked the database for nothing.`);
  const thing = await stage.thing(change);
  const text = newText();
  const underway = () => {
    const { promise, resolve } = Promise.withResolvers<Act>();
    const trap = stage.tap.arm(first, () => promise);
    const answer = stage
      .send(change.name, stage.input(change, thing, text))
      .catch((error: unknown) => error);
    return { trap, answer, goOn: () => resolve("pass") };
  };

  // What was asked before is answered, and nothing new is taken.
  await stage.tap.quiet();
  const half = await halfAsked(stage.running);
  if (typeof programs === "function") {
    const before = stage.running.left().length;
    await programs(stage.world);
    const started = stage.running.left().length - before;
    assert(
      started >= 2,
      "`programs` has to make the server start STUBBORN, which starts one more.",
    );
  }
  const one = underway();
  await one.trap.hit;
  stage.running.stop();
  await pause(500);
  const late = await asked([stage.world.origin, {}], {}).catch(() => undefined);
  assert(
    !late || late.status === 503,
    `It took something new after it was asked to stop. ${late && said(late)}`,
  );
  one.goOn();
  const answer = await one.answer;
  assert(
    typeof answer === "object" && answer !== null && "ok" in answer && answer.ok,
    `${change.name} was asked before the stop, and got no answer: ${JSON.stringify(answer)}`,
  );
  const { how } = await ends(stage.running, "With a request under way");
  assert.equal(how, 0, `It ended with ${how}.\n${stage.running.output()}`);
  half.destroy();

  // The database never answers again. It ends all the same.
  await stage.restart();
  await stage.again(change, thing, text, "stopped while it was under way");
  await stage.tap.quiet();
  const hanging = await halfAsked(stage.running);
  const two = underway();
  await two.trap.hit;
  stage.running.stop();
  await ends(stage.running, "With a database that does not answer");
  two.goOn();
  hanging.destroy();
}

/** How a text can look in a log. */
const spellings = (text: string) => [
  text,
  encodeURIComponent(text),
  Buffer.from(text).toString("base64").replace(/=+$/, ""),
];
export async function secrets(t: Ending, tried: Tried) {
  const marks = new Map<string, string>();
  const mark = (what: string) => {
    const text = newText();
    marks.set(text, what);
    return text;
  };
  const clean = (output: string, when: string) => {
    for (const [text, what] of marks)
      for (const each of spellings(text)) {
        const line = output.split("\n").find((line) => line.includes(each));
        assert(line === undefined, `The log has ${what} ${when}: ${line}`);
      }
  };
  const stage = await Stage.open(t, tried);
  const { origin } = stage.world;
  const wrong = (init: RequestInit, path = "/mcp") =>
    asked([origin + path, init], {}).catch(() => undefined);
  const headers = {
    authorization: `Bearer ${mark("a token")}`,
    cookie: `session=${mark("a cookie")}`,
    "x-api-key": mark("a key"),
  };
  for (const [name, value] of Object.entries(headers))
    await wrong({ method: "POST", body: "{}", headers: { [name]: value } });
  for (const path of ["/", "/mcp", "/v1/", "/healthz"]) {
    await wrong({}, `${path}?token=${mark("a token of an address")}`);
    await wrong({}, `${path}/${mark("a part of an address")}`);
  }
  await wrong({
    ...{ method: "POST", headers: { "content-type": "application/json", ...stage.callers.able } },
    body: `{"text": "${mark("half a body")}`,
  });
  clean(stage.running.output(), "after requests that are wrong");

  await stage.learnIdle();
  for (const action of changesOf(tried)) {
    const places = await stage.placesIn(action);
    const { name } = action;
    const text = `what somebody wrote with ${name}`;
    const good = stage.input(action, await stage.thing(action), mark(text));
    worked(name, await stage.send(name, good));
    await stage.send(name, { ...good, [mark(`a field of ${name}`)]: mark(text) });
    for (const place of places.filter(({ writes }) => writes)) {
      const input = stage.input(action, await stage.thing(action), mark(text));
      await stage.tap.quiet();
      const trap = stage.tap.arm(place, () => "after");
      await stage.send(name, input);
      trap.disarm();
    }
  }
  for (const action of readsOf(tried)) {
    const input = stage.input(action, await stage.thing(action), "");
    await stage.send(action.name, { ...input, notAField: mark(`a field of ${action.name}`) });
  }
  await stage.tap.quiet();
  clean(stage.running.output(), "after changes that the database lost");

  const password = mark("the password of the database");
  const nowhere = `postgres://${mark("the user of the database")}:${password}@127.0.0.1:1/notes`;
  const { program: file, env = {} } = tried;
  const failed = await started(t, { file, env, database: nowhere }).then(
    () => assert.fail("It has to end when it cannot reach its database."),
    (error: unknown) => error,
  );
  assert(failed instanceof NotStarted, String(failed));
  clean(failed.output, "without a database");
}
