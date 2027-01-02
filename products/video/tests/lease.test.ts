/**
 * The right to render, in every order in which things can happen: workers that are slow, late or gone, edits
 * while they work, and restarts. One revision is never rendered twice at the same time, and what is
 * published was made by the worker that held the lease, for the revision that people see.
 */
import assert from "node:assert/strict";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import * as fc from "fast-check";
import { test } from "vitest";
import { Renderer } from "../src/film.ts";
import { Renders } from "../src/renders.ts";
import { Store as Projects } from "../src/store.ts";
import { handle } from "../src/worker.ts";
import { actor, cutOf, giveWay, isNight, runs, rows, type Store, sameFile } from "./services.ts";

type Lease = Awaited<ReturnType<Store["begin"]>>;

const MINUTE = 60_000;
const alice = actor("Alice");
const input = cutOf({ title: "Test", scenes: [{ text: "Demo", seconds: 3 }] });

/** How many of the states that can be reached are tried, those after the fewest events first. All of them at night. */
const STATES = isNight ? Infinity : 20;
/** How many workers are remembered, the last one and some that are late. */
const WORKERS = isNight ? 3 : 2;
const workers = Array.from({ length: WORKERS }, (_, i) => i);
type Event =
  | { what: "begin" | "wait" | "expire" | "edit" | "look" | "restart" }
  | { what: "heartbeat" | "finish" | "fail"; worker: number };
const events: Event[] = [
  ...(["begin", "wait", "expire", "edit", "look", "restart"] as const).map((what) => ({ what })),
  ...(["heartbeat", "finish", "fail"] as const).flatMap((what) =>
    workers.map((worker) => ({ what, worker })),
  ),
];

/** What has to be true, without looking at how the store does it. Times are in milliseconds. */
type World = {
  now: number;
  revision: number;
  video: string;
  /** The oldest first. `until` is when the lease ends. */
  workers: { lease: Lease; until: number; status: "rendering" | "ready" | "failed" }[];
  /** The file that people can download. */
  published: Uint8Array | null;
  begun: number;
};
const start = async (store: Store): Promise<World> => ({
  ...{ now: 1e12, revision: 1, workers: [], published: null, begun: 0 },
  video: (await store.create(alice, input)).id,
});

/** Does one thing to the store, and checks that it answers as it must. */
async function step(store: Store, before: World, event: Event): Promise<World> {
  const world = { ...before, workers: before.workers.map((worker) => ({ ...worker })) };
  const { now, video, revision } = world;
  const holds = ({ status, until }: World["workers"][number]) =>
    status === "rendering" && until > now;
  const end = () => {
    for (const worker of world.workers)
      if (worker.status === "rendering" && !holds(worker)) worker.status = "failed";
  };
  const worker = "worker" in event ? world.workers[event.worker] : undefined;
  switch (event.what) {
    case "begin": {
      if (world.workers.some(holds)) {
        await assert.rejects(store.begin(alice, video, revision, now), { status: 503 });
        break;
      }
      end();
      const lease = await store.begin(alice, video, revision, now);
      world.workers.push({ lease, until: now + 5 * MINUTE, status: "rendering" });
      world.workers = world.workers.slice(-WORKERS);
      world.begun++;
      break;
    }
    case "wait":
      world.now += 3 * MINUTE;
      break;
    case "expire":
      world.now += 5 * MINUTE;
      break;
    case "edit":
      world.revision = (await store.edit(alice, video, revision, (now) => now)).revision;
      world.published = null;
      break;
    case "look": {
      end();
      const last = world.workers.findLast(({ lease }) => lease.revision === revision);
      const job = await store.job(alice, video, revision, now);
      assert.deepEqual(job && { ...job }, last && { job: last.lease.job, status: last.status });
      break;
    }
    case "heartbeat":
      if (!worker) break;
      assert.equal(await store.keep(worker.lease, now), holds(worker));
      if (holds(worker)) worker.until = now + 5 * MINUTE;
      break;
    case "finish": {
      if (!worker) break;
      const file = Uint8Array.of(world.begun, event.worker, 1);
      if (holds(worker) && worker.lease.revision === revision) {
        await store.save(worker.lease, file, now);
        worker.status = "ready";
        world.published = file;
      } else {
        await assert.rejects(store.save(worker.lease, file, now), { status: 409 });
        await store.fail(worker.lease, now); // As the worker does.
        if (worker.status === "rendering") worker.status = "failed";
      }
      break;
    }
    case "fail":
      if (!worker) break;
      await store.fail(worker.lease, now);
      if (worker.status === "rendering") worker.status = "failed";
      break;
    case "restart":
      break;
  }
  assert.ok(world.workers.filter(holds).length <= 1, "Two workers render at the same time");
  assert.equal(await store.rendered(alice, video, world.revision), world.published !== null);
  if (world.published) sameFile(await store.video(alice, video, world.revision), world.published);
  else await assert.rejects(store.video(alice, video, world.revision), { status: 404 });
  return world;
}

test("one worker renders at a time and none publishes late, in every short order of events", async (t) => {
  const { store, take, putBack } = await rows(t);
  const first = await start(await store());
  /** What makes a difference for what can happen next. Everything reachable is tried once from each. */
  const essence = ({ workers, now, revision, published }: World) =>
    JSON.stringify([
      published !== null,
      workers.map((w) => [w.status, Math.max(0, w.until - now), w.lease.revision === revision]),
    ]);
  const states = [{ world: first, taken: await take() }];
  const known = new Set([essence(first)]);
  for (const { world, taken } of states)
    for (const event of events) {
      // The store is another one for each event, so there is a restart between any two.
      await putBack(taken);
      const next = await step(await store(), world, event);
      if (known.has(essence(next)) || states.length >= STATES) {
        // The store has to know the same, and not only what one step showed.
        const seen = await step(await store(), next, { what: "look" });
        await step(await store(), seen, { what: "begin" });
        continue;
      }
      known.add(essence(next));
      states.push({ world: next, taken: await take() });
    }
  await t.annotate(`${states.length} states, ${states.length * events.length} steps`);
  assert.ok(states.length >= (isNight ? 50 : STATES));
});

test("the same holds in long random orders, with and without restarts", async (t) => {
  const { store: open } = await rows(t);
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...events), { maxLength: 60, size: "max" }),
      async (order) => {
        let store = await open();
        let world = await start(store);
        for (const event of order) {
          if (event.what === "restart") store = await open();
          world = await step(store, world, event);
        }
        // Frees the encoder for the next order.
        for (const { lease } of world.workers) await store.fail(lease);
      },
    ),
    runs(10),
  );
});

test("a render of ten minutes keeps the encoder, and gives it back at the end", async (t) => {
  const { db, services } = await rows(t);
  const film = Uint8Array.of(7);
  const work = Effect.gen(function* () {
    const renders = yield* Renders;
    const { id } = yield* (yield* Projects).create(alice, input);
    const task = yield* renders.begin(alice, id, 1);
    const output = yield* Deferred.make<Uint8Array>();
    const renderer = Renderer.of({ render: () => Deferred.await(output) });
    const making = yield* Effect.forkChild(
      handle(task).pipe(Effect.provideService(Renderer, renderer)),
    );
    for (let quarter = 0; quarter < 40; quarter++) {
      yield* TestClock.adjust("15 seconds");
      yield* Effect.promise(() => giveWay(db));
      assert.equal((yield* Effect.flip(renders.begin(alice, id, 1)))._tag, "EncoderBusy");
    }
    yield* Deferred.succeed(output, film);
    yield* Fiber.join(making);
    sameFile(yield* renders.film(alice, id, 1), film);
    yield* renders.begin(alice, id, 1);
  });
  const all = Layer.merge(services, TestClock.layer());
  await Effect.runPromise(Effect.scoped(Effect.provide(work, all)));
});
