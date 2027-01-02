/** A server that takes a request and never answers it. */
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, test, vi } from "vitest";
import { posting, tryToSend } from "./send.ts";

afterEach(() => vi.unstubAllGlobals());
const afterAnHour = (about?: RequestInit) =>
  Effect.gen(function* () {
    const sending = yield* Effect.forkChild(tryToSend("/api/bases", about));
    yield* TestClock.adjust("1 hour");
    return sending.pollUnsafe() === undefined ? "waits" : yield* Fiber.join(sending);
  }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise);

test("reading gives up after a while, so that the page asks again", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  expect(await afterAnHour()).toBeUndefined();
});
test("what somebody wrote is never given up", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  expect(await afterAnHour(posting({}))).toBe("waits");
});
