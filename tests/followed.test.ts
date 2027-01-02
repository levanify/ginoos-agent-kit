/** One number leads from a call of an agent to all that came of it, also to work that was done later. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { action, httpApp, mcpRoute, product, webHandler } from "@miso-agent-stack/product/effect";
import { Context, Effect, Exit, Layer, Logger, References, Schema, Scope } from "effect";
import { JOBS_CALL_STEP, JOBS_STEP, Jobs, job } from "../packages/database/src/effect/index.ts";
import { testLayer } from "../packages/database/src/effect/testing.ts";
import { Closing as ProductClosing } from "../packages/product/src/effect/closing.ts";
import { kit } from "./support.ts";

const secret = "Dear Bob, this is private";
const letter = job({ name: "letters.print", payload: Schema.String, tries: 2 });

/** One database for both tests. To start it takes most of their time, and on a busy computer many seconds. */
const open = Effect.runSync(Scope.make());
const database = Jobs.layer().pipe(
  Layer.provideMerge(testLayer({ name: "letters", migrations: [JOBS_STEP, JOBS_CALL_STEP] })),
);
let stored: Layer.Layer<Layer.Success<typeof database>>;
before(async () => {
  const services = await Effect.runPromise(Layer.buildWithScope(database, open));
  stored = Layer.succeedContext(services);
});
after(() => Effect.runPromise(Scope.close(open, Exit.void)));

test("the number of a call in Kit leads to the job that it stored, until that is done", async (t) => {
  const lines: Readonly<Record<string, unknown>>[] = [];
  const logger = Logger.make(({ message, fiber }) => {
    lines.push({ says: message, ...fiber.getRef(References.CurrentLogAnnotations) });
  });
  const print = action({
    ...{ name: "print", description: "Print a letter.", scope: "write" },
    ...{ input: { text: Schema.String }, answer: Schema.Struct({ id: Schema.String }), errors: [] },
    run: Effect.fnUntraced(function* () {
      yield* Effect.orDie((yield* Jobs).offer(letter, "l_1", { id: "l_1" }));
      return { id: "l_1" };
    }),
  });
  // The first try fails, as when a printer has no paper.
  const printer = Jobs.worker(letter, (_, { number }) =>
    number === 1 ? Effect.fail(new Error(secret)) : Effect.void,
  );
  const letters = printer.pipe(
    Layer.provideMerge(stored),
    Layer.provideMerge(Logger.layer([logger])),
  );
  const scope = Effect.runSync(Scope.make());
  t.after(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  const services = await Effect.runPromise(Layer.buildWithScope(letters, scope));
  const entered = { scopes: ["read", "write"], services: Context.empty() };
  const made = product({ name: "letters", version: "1", actions: [print] });
  const app = httpApp({ routes: [mcpRoute(made, { by: () => Effect.succeed(entered) })] });
  const handle = await Effect.runPromise(Effect.provideContext(webHandler(app), services));

  const { call, reported, logs } = await kit(t, { letters: (request) => handle(request) });
  const { result } = await call("letters_print", { text: secret });
  assert.deepEqual(result.structuredContent, { id: "l_1" });
  const [{ trace } = { trace: "" }] = await reported();
  assert.match(String(trace), /^[0-9a-f-]{36}$/);

  const state = Effect.flatMap(Jobs, (jobs) => jobs.state(letter, "l_1"));
  const end = performance.now() + 20_000;
  while ((await Effect.runPromise(Effect.provideContext(state, services))) !== "done") {
    assert.ok(performance.now() < end, "the letter was not printed");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const ofCall = lines.filter((line) => line.call === trace);
  assert.deepEqual(
    ofCall.map(({ says, job, id, try: number }) => [[says].flat()[0], job, id, number]),
    [
      ["A try of a job failed", "letters.print", "l_1", 1],
      ["A job did its work", "letters.print", "l_1", 2],
    ],
  );
  assert.ok(logs.some((entry) => entry.trace === trace));
  assert.ok(!JSON.stringify([lines, logs]).includes("Bob"));
});

test("an end that takes long names the jobs that it waits for", { timeout: 30_000 }, async (t) => {
  // The two packages do not know each other, and meet at this name.
  const Closing = Context.Reference<Set<{ readonly name: string }>>("@miso-agent-stack/Closing", {
    defaultValue: () => new Set(),
  });
  assert.equal(Closing.key, ProductClosing.key);
  const closing = new Set<{ readonly name: string }>();
  const begun = Promise.withResolvers<void>();
  const paper = Promise.withResolvers<void>();
  t.after(() => paper.resolve());
  const printer = Jobs.worker(letter, () =>
    Effect.uninterruptible(
      Effect.promise(() => {
        begun.resolve();
        return paper.promise;
      }),
    ),
  );
  const letters = printer.pipe(
    Layer.provideMerge(stored),
    Layer.provideMerge(Layer.succeed(Closing, closing)),
  );
  const scope = Effect.runSync(Scope.make());
  const services = await Effect.runPromise(Layer.buildWithScope(letters, scope));
  const offer = Effect.flatMap(Jobs, (jobs) => jobs.offer(letter, "l_2", { id: "l_2" }));
  await Effect.runPromise(Effect.provideContext(offer, services));
  await begun.promise;
  let isClosed = false;
  const closed = Effect.runPromise(Scope.close(scope, Exit.void)).finally(() => (isClosed = true));
  while (closing.size === 0 && !isClosed) await pause(5);
  assert.deepEqual(
    [...closing].map(({ name }) => name),
    ["the jobs letters.print"],
  );
  paper.resolve();
  await closed;
  assert.equal(closing.size, 0);
});
