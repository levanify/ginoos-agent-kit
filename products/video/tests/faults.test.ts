/** What Video does again and again goes on after a round that goes wrong, whatever it was. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { registerHooks } from "node:module";
import { type TestContext, test } from "node:test";
import { Deferred, Effect, Fiber, Layer, References } from "effect";
import { TestClock } from "effect/testing";
import { createVideo as ask, edit, read } from "../public/studio/api.ts";
import { Renderer, renderVideo } from "../src/film.ts";
import { live } from "../src/live.ts";
import { Renders } from "../src/renders.ts";
import { Store } from "../src/store.ts";
import { handle } from "../src/worker.ts";
import { actor, cutOf, DatabaseUnavailable, database, Files, rows } from "./services.ts";

const alice = actor("Alice");
const input = cutOf({ title: "Test", scenes: [{ text: "Demo", seconds: 3 }] });
const film = Uint8Array.of(7);
const faults = {
  "an unexpected error": Effect.die(new TypeError("Not expected")),
  "a database that fails once": Effect.fail(
    new DatabaseUnavailable({ maybeSaved: false, reason: "ECONNREFUSED" }),
  ),
  "a database or bucket that never answers": Effect.never,
};
const silent = Effect.provideService(References.MinimumLogLevel, "None");
/** Lets time go by. The clock is pretended and the database is real, so it gets a moment after each step. */
const pass = Effect.fnUntraced(function* (
  steps: number,
  step: "1 hour" | "1 minute" | "15 seconds",
) {
  for (let i = 0; i < steps; i++) {
    yield* TestClock.adjust(step);
    yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
});

test("old files are removed again after an unexpected error", async (t) => {
  let sweeps = 0;
  const sweep = Effect.suspend(() =>
    ++sweeps === 1 ? faults["an unexpected error"] : Effect.succeed(0),
  );
  const layer = Files.layer();
  t.mock.method(Files, "layer", () =>
    Layer.effect(
      Files,
      Effect.map(Files, (files) => Files.of({ ...files, sweep })),
    ).pipe(Layer.provide(layer)),
  );
  const renderer = Layer.succeed(Renderer, Renderer.of({ render: () => Effect.succeed(film) }));
  const server = live({ origin: "http://video.test", database: await database(t) }, renderer);
  await pass(3, "1 hour").pipe(
    Effect.provide(Layer.provideMerge(server, TestClock.layer())),
    silent,
    Effect.runPromise,
  );
  assert.ok(sweeps > 1);
});

for (const [name, fault] of Object.entries(faults)) {
  test(`a long render keeps the encoder also after ${name}`, async (t) => {
    const { services } = await rows(t);
    const work = Effect.gen(function* () {
      const renders = yield* Renders;
      const { id } = yield* (yield* Store).create(alice, input);
      const task = yield* renders.begin(alice, id, 1);
      const output = yield* Deferred.make<Uint8Array>();
      const renderer = Renderer.of({ render: () => Deferred.await(output) });
      let asked = 0;
      // The first one is from before the work, and the second is the first renewal.
      const keep: typeof renders.keep = (task) =>
        Effect.suspend(() => (++asked === 2 ? fault : renders.keep(task)));
      const making = yield* Effect.forkChild(
        handle(task).pipe(
          Effect.provideService(Renderer, renderer),
          Effect.provideService(Renders, Renders.of({ ...renders, keep })),
        ),
      );
      yield* pass(40, "15 seconds");
      yield* Deferred.succeed(output, film);
      yield* Fiber.join(making);
      return [...(yield* renders.film(alice, id, 1))];
    });
    const made = await work.pipe(
      Effect.provide(Layer.provideMerge(services, TestClock.layer())),
      silent,
      Effect.runPromise,
    );
    assert.deepEqual(made, [...film]);
  });
}

/** In place of HyperFrames: a renderer that hears of nothing any more. */
const deaf = `export const createRenderJob = () => ({}), createConsoleLogger = () => ({}),
  executeRenderJob = () => new Promise(() => process.emit("deaf renderer began"))`;
test("a renderer that does not end when it is told to does not keep the encoder for ever", async (t) => {
  const { deregister } = registerHooks({
    resolve: (name, context, next) =>
      name === "@hyperframes/producer"
        ? { url: `data:text/javascript,${encodeURIComponent(deaf)}`, shortCircuit: true }
        : next(name, context),
  });
  t.after(deregister);
  const began = once(process, "deaf renderer began");
  const ended = (fiber: Fiber.Fiber<unknown, unknown>) =>
    Effect.runPromise(Effect.as(Fiber.await(fiber), true));
  const later = (wait: number) => new Promise((resolve) => setTimeout(() => resolve(false), wait));
  const video = { ...input, id: "v", revision: 1, updated: "2027-01-01T00:00:00.000Z" };
  const work = Effect.gen(function* () {
    const making = yield* Effect.forkDetach(renderVideo(video, [], () => Effect.succeed(film)));
    yield* Effect.promise(() => began);
    // Detached, so that the test also ends when these do not.
    yield* Effect.forkDetach(Fiber.interrupt(making));
    yield* pass(3, "1 minute");
    return yield* Effect.promise(() => Promise.race([ended(making), later(5000)]));
  });
  assert.ok(await work.pipe(Effect.provide(TestClock.layer()), silent, Effect.runPromise));
});

/** A server that takes each request and never answers. */
function neverAnswers(t: TestContext) {
  const limit = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", () => limit(10));
  t.mock.method(globalThis, "fetch", (_: unknown, { signal }: RequestInit = {}) => {
    const { promise, reject } = Promise.withResolvers<Response>();
    signal?.addEventListener("abort", () => reject(signal.reason));
    return promise;
  });
}
const soon = <T>(work: Promise<T>) =>
  Promise.race([
    work.then(
      () => "answered",
      (error: Error) => error.message,
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve("waits"), 200)),
  ]);
test("Studio looks again when the server does not answer, and never gives up what somebody made", async (t) => {
  neverAnswers(t);
  assert.equal(await soon(read("v", "/open")), "The server does not answer.");
  assert.equal(await soon(edit("v", "/edits", {})), "waits");
  assert.equal(await soon(ask({}, "")), "waits");
});
