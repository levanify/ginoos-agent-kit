/** The reranker for a test: in a folder of its own, and ended with the test. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Exit, Scope } from "effect";
import { afterEach, beforeEach } from "vitest";
import { crossEncoder } from "../src/core/cross-encoder.js";
import { logTo } from "../src/core/problem.js";

/** Call it once at the top of a file. */
export function rerankers() {
  let scope: Scope.Closeable;
  let folder = "";
  beforeEach(async () => {
    scope = await Effect.runPromise(Scope.make());
    folder = await mkdtemp(join(tmpdir(), "agent-memory-models-"));
  });
  afterEach(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await rm(folder, { recursive: true, force: true });
  });
  return {
    folder: () => folder,
    /** What lives until the end of the test. */
    scoped: <A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> =>
      Effect.runPromise(Scope.provide(effect, scope)),
    /** Says what it does to `log`. */
    reranker: async (log: (line: string) => void, patienceMs?: number) => {
      const made = await Effect.runPromise(
        crossEncoder({
          folder,
          environment: process.env,
          ...(patienceMs !== undefined && { patienceMs }),
        }).pipe(Scope.provide(scope), Effect.provide(logTo(log))),
      );
      return {
        isReady: made.isReady,
        score: (question: string, passages: string[]) =>
          Effect.runPromise(made.score(question, passages)),
      };
    },
  };
}
