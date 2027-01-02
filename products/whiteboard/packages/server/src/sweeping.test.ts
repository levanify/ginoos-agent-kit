import { Files } from "@miso-agent-stack/database/effect";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, test, vi } from "vitest";
import { sweeping } from "./effect.ts";
import { toErrors } from "./logs.ts";

afterEach(() => void vi.restoreAllMocks());

test("the bucket is cleared up every hour, also after it could not be reached, and after it never answered", async () => {
  const logged = vi.spyOn(console, "error").mockReturnValue();
  let tried = 0;
  const sweep = Effect.suspend(() => {
      tried++;
      if (tried === 2) return Effect.die(new Error("No answer from storage"));
      return tried === 3 ? Effect.never : Effect.succeed(0);
    }),
    never = Effect.die("Only a sweep was asked for"),
    files = Files.of({ sweep, upload: () => never, read: () => never, remove: () => never });
  await Effect.gen(function* () {
    yield* TestClock.adjust("59 minutes");
    expect(tried).toBe(0);
    for (const times of [1, 2, 3]) {
      yield* TestClock.adjust("1 hour");
      expect(tried).toBe(times);
    }
    yield* TestClock.adjust("1 hour");
    expect(tried).toBe(4);
  }).pipe(
    Effect.provide(
      sweeping.pipe(
        Layer.provide(Layer.succeed(Files, files)),
        Layer.provideMerge(toErrors),
        Layer.provideMerge(TestClock.layer()),
      ),
    ),
    Effect.scoped,
    Effect.runPromise,
  );
  // The names of the errors only, because their words could hold what somebody wrote.
  expect(logged.mock.calls.map((said) => said.map((each) => String(each).split("\n")[0]))).toEqual([
    ["Removing old files failed", "Error"],
    ["Removing old files failed", "TimeoutError"],
  ]);
});
