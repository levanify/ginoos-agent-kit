/** A server of a product that somebody kills, see effect-crash.test.ts. It says on its output what it has done. */
import { Effect, Layer, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { Database, type DatabaseError, JOBS_STEP, Jobs, job } from "../src/effect/index.ts";
import { ADD, CARDS } from "./effect-support.ts";

export const STEPS = [CARDS, JOBS_STEP];
export const render = job({ name: "render", payload: Schema.String, tries: 2 });
export const onlyOnce = job({ ...render, name: "once", tries: 1 });

const say = (what: string) =>
  Effect.promise(
    () => new Promise<void>((done) => process.stdout.write(`${what}\n`, () => done())),
  );
const work: Record<
  string,
  Effect.Effect<unknown, DatabaseError, Database | SqlClient.SqlClient | Jobs>
> = {
  /** Stops in the middle of a transaction. */
  half: Effect.gen(function* () {
    const db = yield* Database;
    const jobs = yield* Jobs;
    yield* db.run(ADD, ["kept"]);
    return yield* db.transaction(
      Effect.gen(function* () {
        yield* db.run(ADD, ["lost"]);
        yield* jobs.offer(render, "lost", { id: "lost" });
        yield* say("inside");
        return yield* Effect.never;
      }),
    );
  }),
  /** Saves as fast as it can. Each change is two cards and a job. */
  many: Effect.gen(function* () {
    const db = yield* Database;
    const jobs = yield* Jobs;
    const start = process.argv[4];
    for (let each = 0; ; each++) {
      const name = `${start}-${each}`;
      yield* db.transaction(
        Effect.all([
          db.run(ADD, [name]),
          jobs.offer(render, name, { id: name }),
          db.run(ADD, [name]),
        ]),
      );
      yield* say(name);
    }
  }),
  /** Works on jobs and never ends one. */
  worker: Effect.gen(function* () {
    const db = yield* Database;
    const jobs = yield* Jobs;
    for (const about of [render, onlyOnce]) yield* jobs.offer(about, "film", { id: "film" });
    const never = (about: typeof render) =>
      Jobs.worker(about, (film, { number }) =>
        Effect.gen(function* () {
          yield* db.run(ADD, [`${about.name} ${film} ${number}`]);
          yield* say(about.name);
          return yield* Effect.never;
        }),
      );
    return yield* Layer.launch(Layer.merge(never(render), never(onlyOnce)));
  }).pipe(Effect.provide(Jobs.layer())),
};

if (import.meta.main) {
  const [, , what = "", url = ""] = process.argv;
  const program = work[what];
  if (!program) throw new Error(`There is no ${what}`);
  await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Jobs.layer().pipe(
          Layer.provideMerge(Database.layer({ url, name: "crash", migrations: STEPS })),
        ),
      ),
    ),
  );
}
