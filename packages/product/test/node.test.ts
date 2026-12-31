/** A server and a whole program on Node: what they answer, and how they stop. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { Context, Deferred, Effect, Exit, Logger, Scope } from "effect";
import { httpApp, route } from "../src/effect/index.ts";
import { serve } from "../src/effect/node.ts";
import { app, Notes, stored } from "./notes.ts";

const context = Context.make(Notes, stored);
const signedIn = { authorization: "Bearer write", "content-type": "application/json" };

test("a server on Node answers, streams until it stops, and then ends", async () => {
  const scope = Scope.makeUnsafe();
  const { port } = await Effect.runPromiseWith(context)(
    Scope.provide(serve(app, { port: 0 }), scope),
  );
  const url = `http://127.0.0.1:${port}`;
  assert.deepEqual(await (await fetch(`${url}/healthz`)).json(), { ok: true });
  const echo = await fetch(`${url}/echo`, { method: "POST", headers: signedIn, body: "héé" });
  assert.equal(await echo.text(), "héé");
  const live = await fetch(`${url}/live`);
  assert.equal(live.headers.get("content-type"), "text/event-stream");
  let text = "";
  const began = performance.now();
  const reading = (async () => {
    for await (const part of live.body ?? []) text += new TextDecoder().decode(part);
  })();
  while (!text) await new Promise((resolve) => setTimeout(resolve, 5));
  await Effect.runPromise(Scope.close(scope, Exit.void));
  await reading;
  assert.match(text, /^data: a\ndata: b\n\n/);
  assert.ok(performance.now() - began < 2_000);
  await assert.rejects(fetch(`${url}/healthz`));
});

test("when who asked leaves, a write goes on, and what may stop is no error in the log", async () => {
  const said: unknown[] = [];
  const logger = Logger.layer([Logger.make(({ message }) => said.push(message))]);
  const log: string[] = [];
  const arrived = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()] as const;
  const work = (name: string, at: 0 | 1) =>
    Effect.gen(function* () {
      yield* Deferred.succeed(arrived[at], undefined);
      yield* Effect.sleep("100 millis");
      log.push(name);
      return new Response(name);
    }).pipe(Effect.onInterrupt(() => Effect.sync(() => log.push(`${name} stopped`))));
  const app = httpApp({
    routes: [
      route("POST", "/write", () => work("write", 0)),
      route("GET", "/read", () => Effect.interruptible(work("read", 1))),
    ],
  });
  const leave = Effect.gen(function* () {
    const { port } = yield* serve(app, { port: 0 });
    for (const [at, method, path] of [
      [0, "POST", "write"],
      [1, "GET", "read"],
    ] as const) {
      const caller = new AbortController();
      const init = { method, signal: caller.signal };
      const asked = fetch(`http://127.0.0.1:${port}/${path}`, init);
      yield* Deferred.await(arrived[at]);
      caller.abort();
      yield* Effect.promise(() => assert.rejects(asked));
    }
    yield* Effect.sleep("300 millis");
  });
  await Effect.runPromise(Effect.scoped(leave).pipe(Effect.provide(logger)));
  assert.deepEqual(log.sort(), ["read stopped", "write"]);
  assert.deepEqual(said, []);
});

test("an answer says how long it is, and a stream goes out as it comes", async () => {
  const film = new Uint8Array(520_605).fill(7);
  let left = false;
  const parts = (
    last: (to: ReadableStreamDefaultController<Uint8Array>) => void | Promise<void>,
  ) => {
    let at = 0;
    const pull = async (to: ReadableStreamDefaultController<Uint8Array>) => {
      at += 1;
      if (at > 1) await new Promise((resolve) => setTimeout(resolve, 30));
      if (at < 5) to.enqueue(new Uint8Array(3).fill(at));
      else await last(to);
    };
    const cancel = () => {
      left = true;
    };
    return new Response(new ReadableStream({ pull, cancel }));
  };
  const answers = {
    json: () => Response.json({ a: "é" }),
    film: () => new Response(film, { headers: { "content-type": "video/mp4" } }),
    empty: () => new Response(""),
    nothing: () => new Response(null, { status: 204 }),
    cookies: () =>
      new Response("a", {
        headers: [
          ["set-cookie", "a=1"],
          ["set-cookie", "b=2"],
        ],
      }),
    stream: () => parts((to) => to.close()),
    broken: () => parts((to) => to.error(new Error("broken"))),
    endless: () => parts(() => new Promise(() => {})),
  };
  const routes = Object.entries(answers).map(([path, answer]) =>
    route("GET", `/${path}`, () => Effect.sync(answer)),
  );
  const look = async (port: number) => {
    const ask = (path: string, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
    const lengths: Record<string, string | null> = {};
    for (const path of ["/json", "/film", "/empty", "/nothing", "/cookies", "/stream"] as const) {
      const answer = await ask(path);
      lengths[path] = answer.headers.get("content-length");
      if (path === "/cookies") assert.deepEqual(answer.headers.getSetCookie(), ["a=1", "b=2"]);
      const bytes = Buffer.from(await answer.arrayBuffer());
      if (path === "/film") assert.ok(bytes.equals(film));
      if (path === "/stream") assert.deepEqual([...bytes], [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
    }
    assert.deepEqual(lengths, {
      ...{ "/json": "10", "/film": "520605", "/empty": "0", "/nothing": null, "/cookies": "1" },
      "/stream": null,
    });
    const broken = await ask("/broken");
    assert.equal(broken.status, 200);
    await assert.rejects(broken.arrayBuffer());
    const caller = new AbortController();
    const endless = await ask("/endless", { signal: caller.signal });
    await endless.body?.getReader().read();
    caller.abort();
    while (!left) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { port } = yield* serve(httpApp({ routes }), { port: 0 });
        yield* Effect.promise(() => look(port));
      }),
    ),
  );
});

test("a program says what is wrong with its settings, or answers until it is stopped", async (t) => {
  const start = (env: Record<string, string>) => {
    const program = spawn(process.execPath, [join(import.meta.dirname, "program.ts")], { env });
    t.after(() => program.kill("SIGKILL"));
    return program;
  };
  const wrong = start({ PORT: "none" });
  const said = (await wrong.stderr.toArray()).join("");
  assert.match(said, /Correct these settings:/);
  assert.equal(wrong.exitCode ?? (await once(wrong, "exit"))[0], 1);
  const right = start({ PORT: "0" });
  const [line] = await once(right.stdout, "data");
  assert.equal(await (await fetch(String(line).trim())).text(), "yes");
  right.kill("SIGTERM");
  assert.deepEqual(await once(right, "exit"), [0, null]);
  const slow = start({ PORT: "0", SLOW: "1" });
  await once(slow.stdout, "data");
  slow.kill("SIGTERM");
  assert.deepEqual(await once(slow, "exit"), [1, null]);
});
