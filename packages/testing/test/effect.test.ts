import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Ref } from "effect";
import { heard, sweep } from "../src/effect.ts";

/** A test inside this one, to see how it ends. */
async function ending(work: (t: { after(work: () => unknown): void }) => Promise<unknown>) {
  const works: (() => unknown)[] = [];
  await work({ after: (each) => void works.push(each) });
  for (const each of works) await each();
}

test("what went wrong in the background fails the test that did not expect it", async () => {
  const quiet = Effect.logInfo("A job did its work");
  const warns = Effect.logWarning("A try of a job failed", "Error").pipe(
    Effect.annotateLogs({ job: "video.render", try: 1 }),
  );
  const run = (work: Effect.Effect<unknown>, expected?: RegExp) =>
    ending(async (t) => {
      const log = heard(t);
      if (expected) log.expect(expected);
      await Effect.runPromise(Effect.provide(work, log.layer));
      assert(log.lines.length > 0);
    });
  await run(quiet);
  await assert.rejects(run(warns), {
    message: /^The log has: A try of a job failed Error {"job":"video.render","try":1}\n/,
  });
  await run(warns, /A try of a job failed/);
  await assert.rejects(run(quiet, /A try/), {
    message: /should have a warning like \/A try\/, and/,
  });
  const broke = Effect.ignoreCause(Effect.die(new Error("a bug")), { log: "Error" });
  await assert.rejects(run(broke), { message: /a bug/ });
});

/** A note is shared: a row, a mail, and a line that says that it was sent. */
const world = Effect.sync(() => ({ rows: new Set<string>(), mails: 0, isLocked: false }));
type World = Effect.Success<typeof world>;
const wait = Effect.sleep("1 millis");
const rounds = (
  work: (world: World) => Effect.Effect<unknown>,
  isRight: (world: World) => boolean = ({ rows }) => rows.size === 1,
) =>
  Effect.runPromise(
    sweep({
      ...{ start: world, work, longest: "100 millis" },
      check: (now) => Effect.sync(() => assert(isRight(now), `rows: ${now.rows.size}`)),
    }),
  );

test("an action that can be stopped anywhere and done again passes, and was stopped at every step", async () => {
  const stopped = Ref.makeUnsafe(0);
  const { steps, rounds: all } = await rounds(({ rows }) =>
    Effect.gen(function* () {
      yield* wait;
      yield* Effect.sync(() => rows.add("bob"));
      yield* wait;
    }).pipe(Effect.onInterrupt(() => Ref.update(stopped, (count) => count + 1))),
  );
  // Before every step, and while each of the two waits lasts.
  assert.equal(all, steps + 2);
  assert(Ref.getUnsafe(stopped) > steps / 2, `${Ref.getUnsafe(stopped)} of ${steps}`);
});

test("half a change, a lock that stays and a refusal of the second try are found, and where", async () => {
  await assert.rejects(
    rounds(
      (now) =>
        Effect.gen(function* () {
          const isNew = now.rows.size === 0;
          yield* Effect.sync(() => now.rows.add("bob"));
          yield* wait;
          if (isNew)
            yield* Effect.sync(() => {
              now.mails += 1;
            });
        }),
      ({ mails }) => mails === 1,
    ),
    { message: /^Stopped (before|during) step \d+ of \d+: what is there is wrong\.\n.*rows: 1/ },
  );
  await assert.rejects(
    rounds((now) =>
      Effect.gen(function* () {
        while (now.isLocked) yield* wait;
        now.isLocked = true;
        yield* wait;
        now.rows.add("bob");
        now.isLocked = false;
      }),
    ),
    { message: /it does not work again\.\n.*Timeout/ },
  );
  await assert.rejects(
    rounds(({ rows }) =>
      Effect.gen(function* () {
        if (rows.has("bob")) return yield* Effect.die(new Error("Bob is there already"));
        yield* Effect.sync(() => rows.add("bob"));
        return yield* wait;
      }),
    ),
    { message: /it does not work again\.\n.*Bob is there already/ },
  );
});

test("long work is stopped at every wait, and the other steps are spread", async () => {
  const seen = new Set<number>();
  const { steps, rounds: all } = await Effect.runPromise(
    sweep({
      start: Effect.sync(() => ({ at: 0 })),
      work: (now) =>
        Effect.gen(function* () {
          for (let at = 1; at <= 300; at += 1) {
            yield* Effect.sync(() => {
              now.at = at;
            });
            if (at === 150) yield* wait;
          }
        }).pipe(Effect.onInterrupt(() => Effect.sync(() => void seen.add(now.at)))),
      check: () => Effect.void,
      most: 20,
    }),
  );
  assert(steps >= 300, String(steps));
  assert(all <= 20 && all >= 18, String(all));
  assert(seen.has(150), [...seen].join());
  assert(Math.max(...seen) > 250, [...seen].join());
});
