/** The end: nothing new, then what is under way, then what the layer opened. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Context, Effect, Layer, Logger, Schema, Semaphore, Stream } from "effect";
import {
  action,
  bridge,
  closing,
  type Entered,
  events,
  httpApp,
  mcpRoute,
  product,
  route,
  streamed,
  webHandler,
} from "../src/effect/index.ts";

/** Says what happens to it, and refuses work after it closed. */
class Store extends Context.Service<
  Store,
  { readonly save: (name: string) => Effect.Effect<string> }
>()("@miso-agent-stack/product/test/closing.test/Store") {}
function storeWith(saved: string[]) {
  let isOpen = true;
  const line = Semaphore.makeUnsafe(1);
  const save = (name: string) =>
    line.withPermit(
      Effect.andThen(
        Effect.sleep("20 millis"),
        Effect.sync(() => {
          assert.ok(isOpen, "It is saved while the store is open");
          saved.push(name);
          return name;
        }),
      ),
    );
  const close = Effect.sync(() => {
    isOpen = false;
    saved.push("closed");
  });
  return Layer.effect(
    Store,
    Effect.acquireRelease(Effect.succeed({ save }), () => close),
  );
}
const save = (name: string) => Effect.flatMap(Store, (store) => store.save(name));

test("what began before `close` is done first, also what waits for its turn, and nothing new begins", async () => {
  const saved: string[] = [];
  const { run, close } = bridge(storeWith(saved));
  const works = ["a", "b", "c"].map((name) => run(save(name)));
  const ends = [close(), close()];
  await assert.rejects(run(save("late")), { name: "Error", message: "This is closed already." });
  assert.deepEqual(await Promise.all(works), ["a", "b", "c"]);
  await Promise.all(ends);
  await close();
  assert.deepEqual(saved, ["a", "b", "c", "closed"]);
  await assert.rejects(run(Effect.void), { message: "This is closed already." });
});

test("the layer may still be opening, and one that nobody used closes too", async () => {
  const saved: string[] = [];
  const slow = Layer.unwrap(Effect.as(Effect.sleep("30 millis"), storeWith(saved)));
  const { run, close } = bridge(slow);
  const work = run(save("a"));
  await close();
  assert.equal(await work, "a");
  assert.deepEqual(saved, ["a", "closed"]);
  await bridge(storeWith(saved)).close();
});

test("work without an end is stopped when its time is up, with an error that callers know", async () => {
  const saved: string[] = [];
  class Old extends Error {}
  const rejects = (error: unknown) => new Old(error instanceof Error ? error.message : "");
  const { run, close } = bridge(storeWith(saved), { rejects, longestClose: "50 millis" });
  const hangs = assert.rejects(run(Effect.never), (error) => {
    assert.ok(error instanceof Old);
    return error.message === "This was closed before it was done.";
  });
  await run(save("a"));
  await close();
  await hangs;
  await assert.rejects(run(Effect.void), Old);
  assert.deepEqual(saved, ["a", "closed"]);
});

test("work that starts other work, or closes, does not wait for itself", async () => {
  const saved: string[] = [];
  const { run, close } = bridge(storeWith(saved), { longestClose: "100 millis" });
  const outer = run(
    Effect.promise(async () => {
      const first = await run(save("inner"));
      const end = close();
      const second = await run(save("too late")).catch((error: Error) => error.message);
      return { first, second, end };
    }),
  );
  const { first, second, end } = await outer;
  assert.deepEqual([first, second], ["inner", "This is closed already."]);
  await end;
  assert.deepEqual(saved, ["inner", "closed"]);
  const own = bridge(storeWith([]), { longestClose: "50 millis" });
  await assert.rejects(own.run(Effect.promise(() => own.close())), /closed before/);
});

test("a signal of the caller still ends its work, and says nothing about closing", async () => {
  const { run, close } = bridge(Layer.empty);
  const caller = new AbortController();
  const work = run(Effect.never, { signal: caller.signal });
  const end = close();
  caller.abort();
  await assert.rejects(work, (error: Error) => !/closed/.test(error.message));
  await end;
});

test("requests of a web handler are answered before it closes, and later ones hear that it stops", async () => {
  const saved: string[] = [];
  const { run, close } = bridge(storeWith(saved), { longestClose: "200 millis" });
  const app = httpApp({
    routes: [
      route("POST", "/save", () => Effect.map(save("asked"), (name) => new Response(name))),
      route("GET", "/far", () => Effect.never),
    ],
  });
  const handle = await run(webHandler(app));
  const ask = (path: string, method = "GET") =>
    handle(new Request(`http://a.test${path}`, { method }));
  const [asked, far] = [ask("/save", "POST"), ask("/far")];
  const end = close();
  const late = await ask("/save", "POST");
  assert.equal(late.status, 503);
  assert.match(await late.text(), /stopping/);
  assert.equal(await (await asked).text(), "asked");
  assert.equal((await far).status, 503);
  await end;
  assert.deepEqual(saved, ["asked", "closed"]);
});

test(
  "an answer is done when all of it is read, and one that nobody reads is cut",
  { timeout: 30_000 },
  async () => {
    const saved: string[] = [];
    const { run, close } = bridge(storeWith(saved), { longestClose: "2 seconds" });
    const parts = Stream.range(1, 6).pipe(
      Stream.mapEffect((n) => save(`part ${n}`)),
      Stream.map((name) => new TextEncoder().encode(name)),
    );
    const live = Stream.map(Stream.tick("10 millis"), () => ({ data: "a" }));
    const app = httpApp({
      routes: [
        route("GET", "/parts", () => streamed(parts)),
        route("GET", "/live", () => events(live)),
        route("GET", "/text", () => Effect.succeed(new Response("whole", { status: 201 }))),
        route("GET", "/long", () =>
          Effect.succeed(new Response("whole", { headers: { "content-length": "5" } })),
        ),
        route("GET", "/breaks", () =>
          Effect.succeed(new Response(new ReadableStream({ pull: () => Promise.reject("no") }))),
        ),
      ],
    });
    const handle = await run(webHandler(app));
    const ask = (path: string) => handle(new Request(`http://a.test${path}`));
    const text = await ask("/text");
    assert.deepEqual(
      [text.status, text.headers.get("content-type"), await text.text()],
      [201, "text/plain;charset=UTF-8", "whole"],
    );
    await assert.rejects((await ask("/breaks")).text());
    // A small answer is done at once, or this would take a minute, whether its length is said or not.
    const other = bridge(Layer.empty, { longestClose: "1 minute" });
    const answers = await other.run(webHandler(app).pipe(Effect.provide(storeWith([]))));
    for (const path of ["/text", "/long"]) await answers(new Request(`http://a.test${path}`));
    await other.close();
    await (await ask("/live")).body?.cancel();
    const [read, listens, unread] = [await ask("/parts"), await ask("/live"), await ask("/parts")];
    const [all, heard] = [read.text(), listens.text()];
    const began = performance.now();
    await close();
    assert.equal(await all, [1, 2, 3, 4, 5, 6].map((n) => `part ${n}`).join(""));
    assert.match(await heard, /^:\n\ndata: a\n\n/);
    await assert.rejects(unread.text(), /closed before/);
    // oxlint-disable-next-line kit/no-real-clock -- it may take longer on a busy computer, and never less
    assert.ok(performance.now() - began >= 1_990);
    assert.equal(saved.at(-1), "closed");
  },
);

/** A log that is closed with its layer, and what it was told. */
function closingLog() {
  const said: string[] = [];
  let isOpen = true;
  const logger = Logger.make(({ message }) => said.push(`${message}${isOpen ? "" : " TOO LATE"}`));
  const close = Effect.sync(() => {
    isOpen = false;
  });
  const closing = Layer.effectDiscard(Effect.addFinalizer(() => close));
  return { said, layer: Layer.merge(Logger.layer([logger]), closing) };
}
const stuck = Effect.uninterruptible(Effect.never);
/** Lets what was started go on until it waits for a timer. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
/** Only timers are hurried, and not `performance.now`: to `close` no time has gone by, so its layer has all eight seconds too. */
const hurried = (t: TestContext) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  return async (ms: number) => {
    await settle();
    t.mock.timers.tick(ms);
    await settle();
  };
};
const STOPPED = {
  code: "stopped",
  message: "The server stopped before this was done. It may have been saved.",
};
const CLOSED = { code: "closed", message: "This server is stopping. Try again soon." };

test("who was cut hears that it may have been saved, and only who was never let in may try again", async (t) => {
  const passes = hurried(t);
  const said: unknown[] = [];
  const logger = Logger.layer([Logger.make(({ message }) => said.push(String(message)))]);
  const { run, close } = bridge(logger);
  const app = httpApp({
    routes: [
      route("POST", "/boards/:id", () => stuck),
      route("GET", "/far", () => Effect.never),
      route("GET", "/soon", () => Effect.succeed(new Response("soon"))),
    ],
    headers: { "x-a": "b" },
  });
  const handle = await run(webHandler(app));
  const ask = async (path: string, method = "GET") => {
    const answer = await handle(new Request(`http://a.test${path}`, { method }));
    return [answer.status, answer.headers.get("x-a"), await answer.text()];
  };
  assert.deepEqual(await ask("/soon"), [200, "b", "soon"]);
  const [save, far] = [ask("/boards/secret?key=secret", "POST"), ask("/far")];
  const end = close();
  const first = await ask("/nowhere/secret");
  await ask("/far");
  await passes(7_999);
  assert.equal(said.length, 1, "nobody is cut before the time is up");
  await passes(1);
  const cut = [503, "b", JSON.stringify({ error: STOPPED })];
  assert.deepEqual(await far, cut);
  await passes(8_000);
  assert.deepEqual(await save, cut);
  await end;
  for (const answer of [first, await ask("/soon")])
    assert.deepEqual(answer, [503, "b", JSON.stringify({ error: CLOSED })]);
  assert.deepEqual(said, [
    "GET (no route) was refused: this is closed. Later ones are not listed.",
    "POST /boards/:id was cut: this closed before it was done.",
    "GET /far was cut: this closed before it was done.",
    "It is closed, but something cannot be stopped and goes on. Work left behind: 1.",
  ]);
});

test("the line about a cut request is written before the log closes, and a log that fails stops no answer", async (t) => {
  const passes = hurried(t);
  const app = httpApp({ routes: [route("GET", "/far", () => Effect.never)] });
  const { said, layer } = closingLog();
  const broken = Logger.layer([
    Logger.make(() => {
      throw new Error("This log is gone.");
    }),
  ]);
  for (const log of [layer, broken]) {
    const { run, close } = bridge(log);
    const handle = await run(webHandler(app));
    const ask = () => handle(new Request("http://a.test/far"));
    const far = ask();
    const end = close();
    await passes(8_000);
    await end;
    assert.deepEqual(await (await far).json(), { error: STOPPED });
    assert.deepEqual(await (await ask()).json(), { error: CLOSED });
  }
  assert.equal(said[0], "GET /far was cut: this closed before it was done.");
});

test("an agent whose call is cut gets an answer with its ID, once that is known, and no body is read for it", async (t) => {
  const passes = hurried(t);
  const add = action({
    ...{ name: "add", scope: "write", description: "Adds it.", input: {} },
    ...{ answer: Schema.Struct({}), errors: [] },
    run: () => stuck,
  });
  const entered = { scopes: ["write"], services: Context.empty() } as unknown as Entered<never>;
  const made = product({ name: "a", version: "1", actions: [add] });
  const app = httpApp({
    routes: [
      mcpRoute(made, { by: () => Effect.succeed(entered) }),
      mcpRoute(made, { path: "/asks", by: () => Effect.never }),
    ],
  });
  const { run, close } = bridge(Layer.empty);
  const handle = await run(webHandler(app));
  const ask = async (body: BodyInit, path = "/mcp") => {
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const init = { method: "POST", headers, body, duplex: "half" } as RequestInit;
    const answer = await handle(new Request(`http://a.test${path}`, init));
    return [answer.status, await answer.json()];
  };
  const call = (id?: number) => ({
    ...{ jsonrpc: "2.0", ...(id && { id }), method: "tools/call" },
    params: { name: "add", arguments: {} },
  });
  let taken = 0;
  const endless = new ReadableStream({
    async pull(controller) {
      taken++;
      await new Promise((resolve) => setImmediate(resolve));
      controller.enqueue(new Uint8Array(10));
    },
  });
  const one = ask(JSON.stringify(call(7)));
  const some = ask(JSON.stringify([call(8), call(), call(9)]));
  const notKnown = [ask(JSON.stringify(call(1)), "/asks"), ask(endless, "/asks")];
  const end = close();
  const late = ask(JSON.stringify(call(2)));
  await passes(8_000);
  await passes(8_000);
  await end;
  const text = `Refused (stopped): ${STOPPED.message}`;
  const no = (id: number) => ({
    ...{ jsonrpc: "2.0", id },
    // Kit and the panels read the mark: it may have been saved.
    result: {
      ...{ isError: true, content: [{ type: "text", text }] },
      _meta: { kit: { unconfirmed: true } },
    },
  });
  assert.deepEqual(await one, [200, no(7)]);
  assert.deepEqual(await some, [200, [no(8), no(9)]]);
  for (const answer of notKnown) assert.deepEqual(await answer, [503, { error: STOPPED }]);
  assert.deepEqual(await late, [503, { error: CLOSED }]);
  assert.ok(taken < 3, `${taken} parts were taken`);
});

test("a request is answered also when the layer fails to close", async (t) => {
  const passes = hurried(t);
  const breaks = Layer.effectDiscard(Effect.addFinalizer(() => Effect.die("It does not close.")));
  const { run, close } = bridge(breaks);
  const handle = await run(webHandler(httpApp({ routes: [route("GET", "/a", () => stuck)] })));
  const asked = handle(new Request("http://a.test/a"));
  const end = assert.rejects(close());
  await passes(8_000);
  await end;
  assert.deepEqual(await (await asked).json(), { error: STOPPED });
});

test("what the program began itself has no number, and the warning goes to the log of the web handler", async (t) => {
  const passes = hurried(t);
  const said: unknown[] = [];
  const logger = Logger.layer([Logger.make(({ message }) => said.push(message))]);
  const { run, runtime, close } = bridge(Layer.empty);
  await run(Effect.provide(webHandler(httpApp({ routes: [] })), logger));
  runtime.runFork(stuck);
  const end = close();
  await passes(8_000);
  await end;
  assert.match(String(said), /^It is closed, but what it works with has not ended/);
  assert.doesNotMatch(String(said), /Still closing/);
});

test("a bridge names what of its layer has not closed", async () => {
  const said: unknown[] = [];
  const logger = Logger.layer([Logger.make(({ message }) => said.push(message))]);
  const slow = Layer.effectDiscard(Effect.addFinalizer(() => closing("the browser", stuck)));
  const { run, close } = bridge(Layer.merge(slow, logger), { longestClose: "50 millis" });
  await run(Effect.void);
  await close();
  assert.match(String(said), /has not ended.* Still closing: the browser\.$/);
});

test("it closes in the end although something cannot be stopped, and the log says so", async () => {
  const said: unknown[] = [];
  const logger = Logger.layer([Logger.make(({ message }) => said.push(message))]);
  const working = bridge(logger, { longestClose: "50 millis" });
  await working.run(Effect.void);
  const work = assert.rejects(working.run(stuck), { message: /closed before it was done/ });
  await working.close();
  await work;
  assert.match(String(said), /cannot be stopped.*left behind: 1\./);
  const opening = bridge(Layer.effectDiscard(stuck), { longestClose: "50 millis" });
  const asked = assert.rejects(opening.run(Effect.void), { message: /closed before it was done/ });
  await opening.close();
  await asked;
});

const program = (kind: string, env = {}) =>
  spawn(process.execPath, [join(import.meta.dirname, "stops.ts"), kind], { env });
test("a stopped program answers what it can, leaves the rest behind, and ends in time", async (t) => {
  const server = program("server");
  t.after(() => server.kill("SIGKILL"));
  const url = String((await once(server.stdout, "data"))[0]).trim();
  const asked = ["write", "far"].map((path) => fetch(`${url}${path}`, { method: "POST" }));
  await once(server.stdout, "data");
  server.kill("SIGTERM");
  const [write, far] = await Promise.all(asked);
  assert.equal(await write?.text(), "saved");
  assert.equal(far?.status, 503);
  // With 1 it would say that what still ran kept the rest from closing.
  assert.deepEqual(await once(server, "exit"), [0, null]);
});
test("a program that cannot stop in time names what was still closing", async (t) => {
  for (const [named, says] of [
    ["yes", /^It took too long to stop\..* Still closing: (the browser|the encoder)/],
    ["server", /Still closing: the server, which waits for its last answers\.$/],
    ["no", /Still closing: something without a name\. `closing` gives it one\.$/],
  ] as const) {
    const own = program("stuck", { NAMED: named });
    t.after(() => own.kill("SIGKILL"));
    const url = String((await once(own.stdout, "data"))[0]).trim();
    if (named === "server") {
      fetch(url).catch(() => {});
      await once(own.stdout, "data");
    }
    own.kill("SIGTERM");
    const said = (await own.stderr.toArray()).join("").trim();
    assert.match(said, says);
    assert.equal(own.exitCode ?? (await once(own, "exit"))[0], 1);
  }
});
test("a stopped line answers what it has read, and reads nothing more", async (t) => {
  const line = program("line");
  t.after(() => line.kill("SIGKILL"));
  let said = "";
  line.stdout.on("data", (part) => {
    said += part;
  });
  line.stdin.write(
    '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"slow","arguments":{}}}\n',
  );
  await once(line.stderr, "data");
  line.kill("SIGTERM");
  assert.deepEqual(await once(line, "exit"), [0, null]);
  assert.match(said, /"id":1.*done/);
});
test(
  "a bridge that had to stop work does not keep the program alive",
  { timeout: 30_000 },
  async (t) => {
    const own = program("bridge");
    t.after(() => own.kill("SIGKILL"));
    assert.deepEqual(await once(own, "exit"), [0, null]);
  },
);

test("a program that never closes ends by itself, and not before its work is done", async (t) => {
  for (const [kind, last] of [
    ["open", "done"],
    ["closing", "closed"],
    ["unread", "answered"],
  ] as const) {
    const own = program(kind);
    t.after(() => own.kill("SIGKILL"));
    const said = (await own.stdout.toArray()).join("");
    assert.equal(said.trim(), last);
    assert.equal(own.exitCode ?? (await once(own, "exit"))[0], 0);
  }
});
