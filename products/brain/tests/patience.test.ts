/** The command line and the dashboard do not wait for ever for a server. */
import { createServer, type Server } from "node:http";
import { Console, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { commandsOf } from "../src/cli/commands.js";
import { Remote } from "../src/cli/remote.js";
import { typed } from "../src/cli/words.js";
import { call } from "../web/api.js";
import { settings } from "./inside.js";

/** Takes the question, and says nothing. */
const asked: string[] = [];
let server: Server;
let origin: string;
beforeAll(async () => {
  server = createServer((req) => {
    asked.push(`${req.method} ${req.url}`);
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

it.each([
  [["brains"], /did not answer in time/],
  [["create", "Boats"], /did not answer in time\. It may still do what you asked/],
] as const)(
  "agent-brain %s",
  async (args, said) => {
    const set = settings({ AGENT_BRAIN_URL: origin, AGENT_BRAIN_KEY: "agent-key" });
    const words = typed([...args]);
    const command = commandsOf(set, words)[args[0]];
    const before = asked.length;
    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const running = yield* Effect.forkChild(
          Effect.provideServiceEffect(command, Remote, Remote.for(set, words)),
        );
        yield* Effect.promise(() => expect.poll(() => asked.length).toBe(before + 1));
        yield* TestClock.adjust("2 minutes");
        return yield* Fiber.await(running);
      }).pipe(
        Effect.provideService(Console.Console, globalThis.console),
        Effect.provide(TestClock.layer()),
      ),
    );
    expect(Exit.isFailure(exit) ? String(exit.cause) : "done").toMatch(said);
  },
  10_000,
);

it("the dashboard says that no answer came, and that a change may have been made", async () => {
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
    AbortSignal.abort(new DOMException("late", "TimeoutError")),
  );
  vi.stubGlobal(
    "fetch",
    (_: string, init?: RequestInit) =>
      new Promise((_done, fail) => {
        if (init?.signal?.aborted) fail(init.signal.reason as Error);
      }),
  );
  try {
    await expect(call({ method: "GET", path: "/brains" })).rejects.toThrow(
      "The server did not answer in time. Try again.",
    );
    await expect(call({ method: "POST", path: "/brains", body: {} })).rejects.toThrow(
      /may still be done/,
    );
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
}, 10_000);
