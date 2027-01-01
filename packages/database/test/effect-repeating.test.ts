/** Work in the background goes on, whatever happened in one round. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Exit, Layer, Logger, Scope } from "effect";
import { TestClock } from "effect/testing";
import { repeating } from "../src/effect/index.ts";

const secret = "the words of somebody";
/** What a round can end with. Each one is once, and then it works. */
const faults: Record<string, Effect.Effect<unknown, unknown>> = {
  "an error": Effect.fail(new Error(secret)),
  "an error that nobody expected": Effect.die(new TypeError(secret)),
  "a text": Effect.die(secret),
  "something that throws": Effect.sync(() => {
    throw new Error(secret);
  }),
  "an interruption of its own": Effect.interrupt,
  "a service that never answers": Effect.never,
};
/** Runs `work` every minute with the clock of the test, and gives what the log has. */
async function rounds(
  work: Effect.Effect<unknown, unknown>,
  then: Effect.Effect<void>,
): Promise<string[]> {
  const logs: string[] = [];
  const log = Logger.layer([
    Logger.make(({ message }) => void logs.push([message].flat().join(": "))),
  ]);
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* repeating("Looking", { every: "1 minute", longest: "20 seconds" }, work);
      yield* then;
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(TestClock.layer(), log))),
  );
  return logs;
}

for (const [name, fault] of Object.entries(faults))
  test(`after ${name} the next round runs, and the log says what it was`, async () => {
    let round = 0;
    const work = Effect.suspend(() => (++round === 1 ? fault : Effect.void));
    const logs = await rounds(
      work,
      Effect.gen(function* () {
        yield* TestClock.adjust("59 seconds");
        assert.equal(round, 0);
        yield* TestClock.adjust("1 second");
        assert.equal(round, 1);
        yield* TestClock.adjust("80 seconds");
        assert.equal(round, 2);
        yield* TestClock.adjust("1 minute");
        assert.equal(round, 3);
      }),
    );
    assert.equal(logs.length, 1, logs.join("\n"));
    assert.match(logs[0] ?? "", /^Looking failed: /);
    assert.doesNotMatch(logs.join(), /somebody/);
  });

test("it ends with its scope, also in the middle of a round, and that is no failure", async () => {
  let isStopped = false;
  const work = Effect.onInterrupt(Effect.never, () =>
    Effect.sync(() => {
      isStopped = true;
    }),
  );
  const logs = await rounds(work, TestClock.adjust("1 minute"));
  assert.ok(isStopped);
  assert.deepEqual(logs, []);
});

test("waiting for the next round does not keep a program alive", async () => {
  const before = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  const scope = Effect.runSync(Scope.make());
  await Effect.runPromise(
    Scope.provide(
      repeating("Looking", { every: "1 hour", longest: "1 minute" }, Effect.void),
      scope,
    ),
  );
  await new Promise((resolve) => setImmediate(resolve));
  const after = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  assert.equal(after, before);
  await Effect.runPromise(Scope.close(scope, Exit.void));
});
