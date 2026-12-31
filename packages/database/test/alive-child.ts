/** Uses a database and does not close it. Then the process ends by itself, or is killed if it should leave files behind. */
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { Database, JOBS_STEP, Jobs, job } from "../src/effect/index.ts";
import { openDatabase } from "../src/index.ts";

const TABLE = "CREATE TABLE a (b text)";
const ADD = "INSERT INTO a VALUES ($1)";
const [url = "", how] = process.argv.slice(2);
const about = { url, name: "alive", migrations: [TABLE, JOBS_STEP] };

if (how === "jobs") {
  const Work = job({ name: "work", payload: Schema.Struct({ time: Schema.Number }), tries: 1 });
  // Waits in a way that holds no process by itself, such as for a file that another thread writes.
  const pause = (time: number) =>
    Effect.promise(() => new Promise((done) => setTimeout(done, time).unref()));
  const worker = Jobs.worker(Work, ({ time }) =>
    Effect.andThen(
      pause(time),
      Effect.flatMap(Database, (db) => Effect.asVoid(db.run(ADD, [`job of ${time}`]))),
    ),
  );
  const base = Jobs.layer().pipe(Layer.provideMerge(Database.layer(about)));
  const app = ManagedRuntime.make(Layer.provideMerge(worker, base));
  const offer = (time: number) =>
    Effect.flatMap(Jobs, (jobs) => jobs.offer(Work, { time }, { id: `${time}` }));
  await app.runPromise(Effect.andThen(offer(10), offer(3000)));
} else {
  const db = await openDatabase(about);
  await db.run(ADD, ["x"]);
  await db.transaction((sql) => sql.run(ADD, ["y"]));
  if (how === "killed") process.kill(process.pid, "SIGKILL");
}
