/** What Video does again and again goes on after a round that goes wrong, whatever it was. */
import assert from "node:assert/strict";
import { Deferred, Effect, Fiber, Layer, References } from "effect";
import { TestClock } from "effect/testing";
import { test, vi } from "vitest";
import { createVideo as ask, edit, read } from "../public/studio/api.ts";
import { HyperFrames, Renderer, renderVideo } from "../src/film.ts";
import { live } from "../src/live.ts";
import { Renders } from "../src/renders.ts";
import { Store } from "../src/store.ts";
import { handle } from "../src/worker.ts";
import { actor, cutOf, DatabaseUnavailable, database, Files, giveWay, rows } from "./services.ts";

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
test("old files are removed again after an unexpected error", async (t) => {
  let sweeps = 0;
  const sweep = Effect.suspend(() =>
    ++sweeps === 1 ? faults["an unexpected error"] : Effect.succeed(0),
  );
  const layer = Files.layer();
  vi.spyOn(Files, "layer").mockImplementation(() =>
    Layer.effect(
      Files,
      Effect.map(Files, (files) => Files.of({ ...files, sweep })),
    ).pipe(Layer.provide(layer)),
  );
  const renderer = Layer.succeed(Renderer, Renderer.of({ render: () => Effect.succeed(film) }));
  const server = live({ origin: "http://video.test", database: await database(t) }, renderer);
  const hours = Effect.gen(function* () {
    for (let hour = 0; hour < 5 && sweeps < 2; hour++) {
      yield* TestClock.adjust("1 hour");
      yield* Effect.promise(() => giveWay());
    }
  });
  await hours.pipe(
    Effect.provide(Layer.provideMerge(server, TestClock.layer())),
    silent,
    Effect.runPromise,
  );
  assert.ok(sweeps > 1);
});

for (const [name, fault] of Object.entries(faults)) {
  test(`a long render keeps the encoder also after ${name}`, async (t) => {
    const { db, services } = await rows(t);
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
      for (let quarter = 0; quarter < 40; quarter++) {
        yield* TestClock.adjust("15 seconds");
        yield* Effect.promise(() => giveWay(db));
      }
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

test("a renderer that does not end when it is told to does not keep the encoder for ever", async (t) => {
  const began = Promise.withResolvers<void>();
  // It hears of nothing any more.
  const deaf = () => {
    began.resolve();
    return new Promise<null>(() => {});
  };
  const video = { ...input, id: "v", revision: 1, updated: "2027-01-01T00:00:00.000Z" };
  const work = Effect.gen(function* () {
    const making = yield* Effect.forkDetach(renderVideo(video, [], () => Effect.succeed(film)));
    yield* Effect.promise(() => began.promise);
    // Detached, so that the test also ends when these do not.
    yield* Effect.forkDetach(Fiber.interrupt(making));
    yield* Effect.promise(() => giveWay());
    assert.equal(making.pollUnsafe(), undefined, "It waits for the renderer for some time");
    while (!making.pollUnsafe()) {
      yield* TestClock.adjust("1 minute");
      yield* Effect.promise(() => giveWay());
    }
  });
  // The signal ends this if the renderer is waited for until the test is out of time.
  await work.pipe(
    Effect.provideService(HyperFrames, deaf),
    Effect.provide(TestClock.layer()),
    silent,
    (all) => Effect.runPromise(all, { signal: t.signal }),
  );
});

test("a film that does not go on any more fails, and a slow one does not", async (t) => {
  const video = { ...input, id: "v", revision: 1, updated: "2027-01-01T00:00:00.000Z" };
  const began = Promise.withResolvers<void>();
  const seen = { stopped: false, goesOn: () => {} };
  const slow: typeof HyperFrames.Service = (_project, _out, stop, goesOn) => {
    seen.goesOn = goesOn;
    began.resolve();
    return new Promise((done) =>
      stop.addEventListener("abort", () => {
        seen.stopped = true;
        done("It was stopped");
      }),
    );
  };
  const work = Effect.gen(function* () {
    const making = yield* Effect.forkDetach(renderVideo(video, [], () => Effect.succeed(film)));
    yield* Effect.promise(() => began.promise);
    const minutes = Effect.fnUntraced(function* (count: number) {
      for (let minute = 0; minute < count; minute++) {
        yield* TestClock.adjust("1 minute");
        yield* Effect.promise(() => giveWay());
      }
    });
    for (let minute = 0; minute < 3 * 60; minute += 5) {
      seen.goesOn();
      yield* minutes(5);
    }
    assert.equal(seen.stopped, false, "It still went on");
    yield* minutes(20);
    assert.equal(seen.stopped, true);
    return yield* Effect.flip(Fiber.join(making));
  });
  const failure = await work.pipe(
    Effect.provideService(HyperFrames, slow),
    Effect.provide(TestClock.layer()),
    silent,
    (all) => Effect.runPromise(all, { signal: t.signal }),
  );
  assert.equal(failure._tag, "RenderFailed");
});

/** A server that takes each request and never answers, and a clock that the test moves. */
function neverAnswers() {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  vi.spyOn(AbortSignal, "timeout").mockImplementation((wait) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(), wait);
    return limit.signal;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation((_, { signal } = {}) => {
    const { promise, reject } = Promise.withResolvers<Response>();
    signal?.addEventListener("abort", () => reject(signal.reason));
    return promise;
  });
}
/** What is known of this work after an hour. */
async function afterAnHour(work: Promise<unknown>) {
  let now = "waits";
  void work.then(
    () => (now = "answered"),
    (error: Error) => (now = error.message),
  );
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  return now;
}
test("Studio looks again when the server does not answer, and never gives up what somebody made", async () => {
  neverAnswers();
  assert.equal(await afterAnHour(read("v", "/open")), "The server does not answer.");
  assert.equal(await afterAnHour(edit("v", "/edits", {})), "waits");
  assert.equal(await afterAnHour(ask({}, "")), "waits");
});
