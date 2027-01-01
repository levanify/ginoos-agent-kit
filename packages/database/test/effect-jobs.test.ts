import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { Effect, Exit, Layer, Logger, References, Schedule, Schema, Scope } from "effect";
import {
  Database,
  type DeadJob,
  type Handler,
  JOBS_CALL_STEP,
  JOBS_STEP,
  type Job,
  Jobs,
  job,
  type WorkerOptions,
} from "../src/effect/index.ts";
import { ADD, atEnd, CARDS, newUrl, titles, use } from "./effect-support.ts";

const Cut = Schema.Struct({ video: Schema.String, revision: Schema.Number });
type Cut = typeof Cut.Type;
const render = job({
  name: "video.render",
  payload: Cut,
  tries: 3,
  wait: Schedule.spaced("10 millis"),
});
const cut: Cut = { video: "v", revision: 1 };
const jobs = <A, E, R>(work: (jobs: Jobs["Service"]) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(Jobs, work);

/** Servers on one database, each with its own connections, and what they logged. */
async function place(t: TestContext, steps = [CARDS, JOBS_STEP, JOBS_CALL_STEP]) {
  const url = await newUrl(t);
  const logs: string[] = [];
  const about: Readonly<Record<string, unknown>>[] = [];
  const log = Logger.layer([
    Logger.make(({ message, fiber }) => {
      logs.push(JSON.stringify(message));
      about.push({ says: [message].flat()[0], ...fiber.getRef(References.CurrentLogAnnotations) });
    }),
  ]);
  const base = Jobs.layer().pipe(
    Layer.provideMerge(Database.layer({ url, name: "video", migrations: steps })),
    Layer.provideMerge(log),
  );
  // In memory, there is one database for all of them.
  const one = await start(t, base);
  /** Starts workers, and gives what stops them. */
  const work = async <P, E, R extends Jobs | Database>(
    about: Job<P>,
    handler: Handler<P, E, R>,
    options?: WorkerOptions<P, E, R>,
  ) => {
    const scope = Effect.runSync(Scope.make());
    const layer = Jobs.worker(about, handler, options);
    await one.run(Layer.buildWithScope(layer, scope));
    const stop = () => one.run(Scope.close(scope, Exit.void));
    atEnd(t, stop);
    return stop;
  };
  return { ...one, work, logs, about, url };
}
async function start<R, E>(t: TestContext, layer: Layer.Layer<R, E>) {
  const scope = Effect.runSync(Scope.make());
  const context = await Effect.runPromise(Layer.buildWithScope(layer, scope));
  atEnd(t, () => Effect.runPromise(Scope.close(scope, Exit.void)));
  return {
    run: <A, E, N extends R>(work: Effect.Effect<A, E, N>) =>
      Effect.runPromise(Effect.provideContext(work, context as never) as Effect.Effect<A, E>),
  };
}
async function until(what: () => boolean | Promise<boolean>, longest = 15_000) {
  const end = performance.now() + longest;
  while (!(await what())) {
    assert(performance.now() < end, "It took too long");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("A job is stored with the change or not at all, and an ID counts once", async (t) => {
  const { run, work } = await place(t);
  const seen: string[] = [];
  const save = (title: string, id: string, end: Effect.Effect<void, string>) =>
    use((db) =>
      db.transaction(
        Effect.all([db.run(ADD, [title]), jobs((all) => all.offer(render, cut, { id })), end]),
      ),
    );
  await assert.rejects(run(save("lost", "lost", Effect.fail("no"))));
  await run(save("kept", "v:1", Effect.void));
  await run(save("kept too", "v:1", Effect.void));
  assert.equal(await run(jobs((all) => all.state(render, "lost"))), undefined);
  assert.equal(await run(jobs((all) => all.state(render, "v:1"))), "waiting");
  await work(render, ({ video }, { id, number }) =>
    Effect.sync(() => void seen.push(`${video} ${id} ${number}`)),
  );
  const isDone = async () => (await run(jobs((all) => all.state(render, "v:1")))) === "done";
  await until(isDone);
  // Also after it was done.
  await run(jobs((all) => all.offer(render, cut, { id: "v:1" })));
  assert(await isDone());
  assert.deepEqual(seen, ["v v:1 1"]);
  assert.deepEqual(await run(titles), ["kept", "kept too"]);
  // Unless this one may come again.
  await run(jobs((all) => all.offer(render, cut, { id: "v:1", again: true })));
  await until(() => seen.length === 2);
});

test("A job that fails is tried again, and then it is dead where people can see it", async (t) => {
  const { run, work, logs } = await place(t);
  const told: (DeadJob & Cut)[] = [];
  const tries: number[] = [];
  let isBroken = true;
  await work(
    render,
    (_, { number }) => {
      tries.push(number);
      return isBroken ? Effect.fail(new Error("the words of somebody")) : Effect.void;
    },
    {
      onDead: (payload, dead) =>
        Effect.andThen(
          use((db) => db.run(ADD, [`dead ${dead.id}`])),
          Effect.sync(() => void told.push({ ...payload, ...dead })),
        ),
    },
  );
  await run(jobs((all) => all.offer(render, cut, { id: "v:1" })));
  // `onDead` ran in a transaction. Others see what it noted once that is saved.
  await until(async () => (await run(titles)).length > 0);
  assert.equal(told.length, 1);
  assert.deepEqual(tries, [1, 2, 3]);
  assert.deepEqual([told[0]?.id, told[0]?.video, told[0]?.tries], ["v:1", "v", 3]);
  assert.match(told[0]?.why ?? "", /Error\n\s+at /);
  assert(logs.some((line) => line.includes("A job is dead")));
  const [dead] = await run(jobs((all) => all.dead()));
  assert.equal(dead?.id, "v:1");
  assert.doesNotMatch(JSON.stringify([dead, logs, told]), /somebody/);
  assert.deepEqual(await run(titles), ["dead v:1"]);
  isBroken = false;
  assert.equal(await run(jobs((all) => all.revive(render, "v:1"))), true);
  await until(async () => (await run(jobs((all) => all.state(render, "v:1")))) === "done");
  assert.equal(await run(jobs((all) => all.revive(render, "v:1"))), false);
  assert.equal(await run(jobs((all) => all.forget(render, "v:1"))), true);
  assert.equal(await run(jobs((all) => all.state(render, "v:1"))), undefined);
});

test("A worker that is stopped gives its job back at once, and no try is lost", async (t) => {
  const { run, work } = await place(t);
  const once = job({ ...render, tries: 1 });
  const state = () => run(jobs((all) => all.state(once, "v:1")));
  const begun = Promise.withResolvers<void>();
  const stop = await work(once, () => Effect.andThen(Effect.sync(begun.resolve), Effect.never));
  await run(jobs((all) => all.offer(once, cut, { id: "v:1" })));
  // The queue fetches a job before a worker has it, and calls it running from then on.
  await begun.promise;
  assert.equal(await state(), "running");
  const before = performance.now();
  await stop();
  assert(performance.now() - before < 5000);
  assert.equal(await state(), "waiting");
  // So `tries: 1` does not mean that it starts only once.
  const seen: number[] = [];
  await work(once, (_, { number }) => Effect.sync(() => void seen.push(number)));
  await until(async () => (await state()) === "done");
  assert.deepEqual(seen, [1]);
});

test("Work that ends itself with an interruption has failed, like any other", async (t) => {
  const { run, work } = await place(t);
  let runs = 0;
  await work(render, () => {
    runs++;
    return Effect.interrupt;
  });
  await run(jobs((all) => all.offer(render, cut, { id: "v:1" })));
  await until(async () => (await run(jobs((all) => all.state(render, "v:1")))) === "dead");
  assert.equal(runs, 3);
});

test("Several workers share the jobs, each job goes to one, and a slow one has a limit", async (t) => {
  const { run, work } = await place(t);
  const seen: string[] = [];
  let now = 0;
  let most = 0;
  const handler = (_: Cut, { id }: { id: string }) =>
    Effect.gen(function* () {
      most = Math.max(most, ++now);
      yield* Effect.sleep(20);
      now--;
      seen.push(id);
    });
  await run(
    Effect.forEach(
      Array.from({ length: 40 }, (_, i) => `v:${i}`),
      (id) => jobs((all) => all.offer(render, cut, { id })),
    ),
  );
  await work(render, handler, { atOnce: 4 });
  await work(render, handler, { atOnce: 4 });
  await until(() => seen.length === 40);
  assert.equal(new Set(seen).size, 40);
  assert(most > 1 && most <= 8);
  const slow = job({ ...render, name: "slow", tries: 1, longest: "50 millis" });
  await work(slow, () => Effect.never);
  await run(jobs((all) => all.offer(slow, cut, { id: "s" })));
  await until(async () => (await run(jobs((all) => all.state(slow, "s")))) === "dead");
});

test("A handler that cannot be stopped does not hold up the end of the process", async (t) => {
  const url = await newUrl(t);
  const scope = Effect.runSync(Scope.make());
  let isRunning = false;
  const stubborn = Jobs.worker(render, () =>
    Effect.andThen(
      Effect.sync(() => {
        isRunning = true;
      }),
      Effect.uninterruptible(Effect.sleep("20 seconds")),
    ),
  );
  const all = stubborn.pipe(
    Layer.provideMerge(Jobs.layer()),
    Layer.provideMerge(Database.layer({ url, name: "video", migrations: [JOBS_STEP] })),
  );
  const context = await Effect.runPromise(Layer.buildWithScope(all, scope));
  await Effect.runPromise(
    jobs((each) => each.offer(render, cut, { id: "v:1" })).pipe(Effect.provideContext(context)),
  );
  await until(() => isRunning);
  const before = performance.now();
  await Effect.runPromise(Scope.close(scope, Exit.void));
  assert(performance.now() - before < 8000);
});

test("A dead job that cannot be noted does not keep the product from hearing of later ones", async (t) => {
  const { run, work, logs } = await place(t);
  const hopeless = job({ ...render, tries: 1 });
  let isRepaired = false;
  for (const id of ["v:1", "v:2", "v:3"])
    await run(jobs((all) => all.offer(hopeless, cut, { id })));
  await work(hopeless, () => Effect.fail(new Error("the words of somebody")), {
    onDead: (_, { id }) => {
      if (id === "v:1" && !isRepaired) return Effect.die(new Error("the words of somebody"));
      return Effect.asVoid(use((db) => db.run(ADD, [id])));
    },
  });
  await until(async () => (await run(titles)).length === 2);
  assert.deepEqual(await run(titles), ["v:2", "v:3"]);
  assert(logs.some((line) => line.includes("A dead job could not be told of")));
  // It is not given up either.
  isRepaired = true;
  await until(async () => (await run(titles)).length === 3);
  assert.deepEqual(await run(titles), ["v:2", "v:3", "v:1"]);
  assert.doesNotMatch(JSON.stringify(logs), /somebody/);
});

test("A note of a dead job that never ends is given up, and later ones are told", async (t) => {
  const { run, work } = await place(t);
  const hopeless = job({ ...render, tries: 1 });
  for (const id of ["v:1", "v:2"]) await run(jobs((all) => all.offer(hopeless, cut, { id })));
  await work(hopeless, () => Effect.fail(new Error("no")), {
    longestNote: "100 millis",
    onDead: (_, { id }) =>
      id === "v:1" ? Effect.never : Effect.asVoid(use((db) => db.run(ADD, [id]))),
  });
  await until(async () => (await run(titles)).length === 1);
  assert.deepEqual(await run(titles), ["v:2"]);
});

const CALL = "0a1b2c3d-2222-4333-8444-555555555555";
const OTHER = "ffffffff-2222-4333-8444-555555555555";
/** As `@agent-kit/product` marks what a call does. */
const inCall = (trace: string) => Effect.annotateLogs({ trace });

test("The number of a call leads to each try of its job, and ends there", async (t) => {
  const { run, work, about } = await place(t);
  const next = job({ ...render, name: "video.tell" });
  const offer = (id: string) => jobs((all) => all.offer(render, cut, { id, again: true }));
  const stateOf = (id: string) => run(jobs((all) => all.state(render, id)));
  // The second offer does nothing, so the job belongs to the first call.
  await run(offer("v:1").pipe(inCall(CALL)));
  await run(offer("v:1").pipe(inCall(OTHER)));
  await run(use((db) => db.transaction(offer("v:2").pipe(inCall(CALL)))));
  await run(offer("v:3"));
  // What no call of Kit can have is not kept.
  await run(offer("v:4").pipe(inCall("the words of somebody")));
  await work(render, (_, { id, number }) =>
    Effect.gen(function* () {
      yield* Effect.logInfo("working");
      if (id === "v:2" || number === 1) return yield* Effect.fail(new Error("no"));
      return yield* (yield* Jobs).offer(next, cut, { id });
    }).pipe(Effect.orDie),
  );
  await until(async () => (await stateOf("v:1")) === "done" && (await stateOf("v:2")) === "dead");
  await until(async () => (await stateOf("v:3")) === "done" && (await stateOf("v:4")) === "done");
  await until(() => about.some(({ says }) => says === "A job is dead"));
  const linesOf = (id: string) => about.filter((line) => line.id === id);
  const line = { job: "video.render", id: "v:1", of: 3, call: CALL };
  assert.deepEqual(linesOf("v:1"), [
    { ...line, says: "working", try: 1 },
    { ...line, says: "A try of a job failed", try: 1 },
    { ...line, says: "working", try: 2 },
    { ...line, says: "A job did its work", try: 2 },
  ]);
  assert.deepEqual(linesOf("v:2").at(-1), {
    ...{ says: "A job is dead", job: "video.render", id: "v:2", tries: 3, call: CALL },
  });
  const [dead] = await run(jobs((all) => all.dead()));
  assert.equal(dead?.call, CALL);
  for (const id of ["v:3", "v:4"]) assert(linesOf(id).every((line) => !("call" in line)));
  // A job that stores the next one would hand the number on for ever.
  const numbers = use((db) =>
    db.all<{ call: string | null }>("SELECT call FROM agent_jobs WHERE queue_name = 'video.tell'"),
  );
  assert.deepEqual(new Set((await run(numbers)).map(({ call }) => call)), new Set([null]));
  // Once it is done, the ID may come again, and then it is the job of that call.
  await run(offer("v:1").pipe(inCall(OTHER)));
  await until(() => linesOf("v:1").some(({ call }) => call === OTHER));
});

test("Without the step for numbers, and with jobs from before it, everything works as it did", async (t) => {
  const { run, work, about } = await place(t, [CARDS, JOBS_STEP]);
  const stateOf = (id: string) => run(jobs((all) => all.state(render, id)));
  await run(jobs((all) => all.offer(render, cut, { id: "v:1" })).pipe(inCall(CALL)));
  const stop = await work(render, () => Effect.void);
  await until(async () => (await stateOf("v:1")) === "done");
  assert.deepEqual(await run(jobs((all) => all.dead())), []);
  await stop();
  // The next release adds the step while this server still runs, and it goes on storing jobs without a number.
  await run(use((db) => db.run(JOBS_CALL_STEP)));
  await run(jobs((all) => all.offer(render, cut, { id: "v:2" })).pipe(inCall(CALL)));
  const layer = Jobs.layer().pipe(Layer.provide(Layer.succeedContext(await run(Effect.context()))));
  const seen: string[] = [];
  const scope = Effect.runSync(Scope.make());
  atEnd(t, () => run(Scope.close(scope, Exit.void)));
  const worker = Jobs.worker(render, (_, { id }) => Effect.sync(() => void seen.push(id)));
  await run(Layer.buildWithScope(Layer.provide(worker, layer) as Layer.Layer<never>, scope));
  await until(async () => (await stateOf("v:2")) === "done");
  assert.deepEqual(seen, ["v:2"]);
  assert(about.every((line) => !("call" in line)));
});
