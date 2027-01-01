/** A thread for scripts that starts and never says a word. */
import { EventEmitter } from "node:events";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { expect, test, vi } from "vitest";
import { Scripts, scriptsLayer } from "./scripts.ts";

const threads = vi.hoisted(() => ({ ended: 0 }));
vi.mock("node:worker_threads", () => ({
  Worker: class extends EventEmitter {
    unref = () => undefined;
    postMessage = () => undefined;
    terminate = () => {
      threads.ended++;
      return Promise.resolve(0);
    };
  },
}));

test("scripts do not wait for ever for a thread that does not start", async () => {
  const run = Effect.gen(function* () {
    const scripts = yield* Scripts;
    // More than there are threads, so the last one gets its turn only if the others are given up.
    const all = yield* Effect.forkChild(
      Effect.forEach([1, 2, 3], (input) => scripts.run({ code: "", input }), { concurrency: 3 }),
    );
    for (let minute = 0; minute < 5; minute++) yield* TestClock.adjust("1 minute");
    return all.pollUnsafe() === undefined ? "still waiting" : yield* Fiber.join(all);
  });
  const answers = await Effect.runPromise(
    Effect.provide(run, Layer.provideMerge(scriptsLayer, TestClock.layer())),
  );
  expect(answers).toEqual(
    Array.from({ length: 3 }, () => ({ problem: "Scripts cannot run on this server" })),
  );
  expect(threads.ended).toBeGreaterThanOrEqual(3);
});
