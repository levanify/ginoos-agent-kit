import { Files, StorageUnavailable } from "@miso-agent-stack/database/effect";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { restart } from "./support.ts";

/** Files that nobody refers to any more are removed every hour, whatever went wrong the hour before. */

const HOUR = 60 * 60_000;
let sweeps = 0;
let sweep: Effect.Effect<number, StorageUnavailable>;
beforeEach(async () => {
  sweeps = 0;
  const files = Layer.succeed(Files, {
    upload: () => Effect.die(new Error("Nothing is uploaded here.")),
    read: () => Effect.undefined,
    remove: () => Effect.void,
    sweep: Effect.suspend(() => {
      sweeps++;
      return sweep;
    }),
  });
  vi.spyOn(Files, "layer").mockReturnValue(files);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await restart();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each([
  ["had an unexpected error", Effect.die(new TypeError("x is undefined"))],
  ["could not reach the storage", new StorageUnavailable({ method: "DELETE", reason: "timeout" })],
  ["never ended", Effect.never],
] as const)("goes on with the next hour when one %s", async (_, fault) => {
  sweep = Effect.suspend(() => fault);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(sweeps).toBe(1);
  sweep = Effect.succeed(0);
  // One that never ends is stopped after half an hour.
  await vi.advanceTimersByTimeAsync(1.5 * HOUR);
  expect(sweeps).toBe(2);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(sweeps).toBe(3);
});
