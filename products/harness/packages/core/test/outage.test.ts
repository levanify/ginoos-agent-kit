import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import {
  Folders,
  Gateway,
  type Harness,
  Host,
  type LogEventBody,
  makeEngine,
  makeMemoryStore,
  PartFailed,
  Store,
} from "../src/effect.ts";

/** A database that is away at the worst moment: while a message or the end of a turn is saved. */

const owner = { owner: "me", person: "me", organization: null };
const message = { model: "claude-opus-5-6", text: "pay Ada" };
const red = { mediaType: "image/png", data: "iVBORw0KGgo=" } as const;
const away = new PartFailed({ part: "store", cause: new Error("Connection terminated") });
const faults = [
  ["has an unexpected error", Effect.die(new TypeError("x is undefined"))],
  ["refuses", Effect.fail(away)],
  ["never answers", Effect.never],
] as const;
type Fault = (typeof faults)[number][1];

type Place = LogEventBody["type"] | "image";

/** Time passes, and what does not depend on the clock gets its moment too. */
const pass = (seconds: number) =>
  Effect.gen(function* () {
    for (let second = 0; second < seconds; second += 5) {
      yield* TestClock.withLive(Effect.sleep("1 millis"));
      yield* TestClock.adjust("5 seconds");
    }
  });
/** How something ends within three minutes. */
const endOf = Effect.fnUntraced(function* <A, E>(work: Effect.Effect<A, E>) {
  const fiber = yield* Effect.forkChild(work, { startImmediately: true });
  for (let round = 0; round < 36 && !fiber.pollUnsafe(); round++) yield* pass(5);
  return fiber.pollUnsafe() ?? "still waits";
});

/** An engine whose store does `fault` the first `times` times that something is saved at this place. */
const world = Effect.fnUntraced(function* (fault: Fault, place: Place, times: number) {
  let left = times;
  const isHit = (one: Place) => one === place && left-- > 0;
  // Nothing may still wait when the test is over, also on code that waits for ever.
  const isOver = Deferred.makeUnsafe<never, PartFailed>();
  const hit = Effect.raceFirst(fault, Deferred.await(isOver));
  const store = makeMemoryStore();
  const prompts: string[] = [];
  const settled: unknown[] = [];
  const harness: Harness = {
    id: "claude",
    accepts: ["login"],
    start: () =>
      Effect.succeed({
        id: "s",
        run: ({ text }) =>
          Effect.suspend(() => {
            prompts.push(text);
            const done = { result: { status: "completed" as const }, usage: null };
            return text === "for ever" ? Effect.never : Effect.succeed(done);
          }),
        interrupt: Effect.void,
      }),
  };
  const scope = yield* Scope.make();
  yield* Effect.addFinalizer(() => {
    left = 0;
    Deferred.doneUnsafe(isOver, Exit.fail(away));
    return Effect.andThen(endOf(Scope.close(scope, Exit.void)), pass(30));
  });
  const engine = yield* makeEngine({ harnesses: [harness] }).pipe(
    Scope.provide(scope),
    Effect.provideService(Store, {
      ...store,
      append: (id, turnId, body) => (isHit(body.type) ? hit : store.append(id, turnId, body)),
      putImage: (...given) => (isHit("image") ? hit : store.putImage(...given)),
    }),
    Effect.provideService(Folders, {
      open: () => Effect.succeed({ workspace: "/w", home: "/h" }),
      remove: () => Effect.void,
    }),
    Effect.provideService(Gateway, {
      grant: () => Effect.succeed({ access: { type: "login" as const }, mcpServers: [] }),
    }),
    Effect.provideService(Host, {
      credential: () => Effect.succeed({ type: "login" as const }),
      mcpServers: () => Effect.succeed([]),
      mayGoOn: () => Effect.succeed(true),
      charge: () => Effect.succeed((usage) => Effect.sync(() => void settled.push(usage))),
      audit: () => Effect.void,
    }),
  );
  const { id } = yield* engine.createConversation(owner);
  const log = store.readLog(id, 0);
  const ends = Effect.map(log, (events) =>
    events.flatMap((event) => (event.type === "turn.ended" ? [event.result.status] : [])),
  );
  const back = () => {
    left = 0;
  };
  return { engine, store, scope, id, log, ends, back, prompts, settled };
});

it.effect.each(faults)("saves the end of a turn when the database is back: it %s", ([, fault]) =>
  Effect.gen(function* () {
    const { engine, id, ends, back } = yield* world(fault, "turn.ended", Infinity);
    expect(yield* endOf(engine.send(id, message))).toMatchObject({ _tag: "Success" });
    yield* pass(600);
    expect(yield* ends).toEqual([]);
    // Whoever writes now hears that, and does not wait for as long as the database is away.
    const next = yield* endOf(engine.send(id, message));
    expect(next).toMatchObject({ _tag: "Failure" });
    expect(JSON.stringify(next)).toContain("could not be saved yet");

    back();
    yield* pass(90);
    expect(yield* ends).toEqual(["completed"]);
    expect(yield* endOf(engine.send(id, message))).toMatchObject({ _tag: "Success" });
    yield* endOf(engine.idle(id));
    expect(yield* ends).toEqual(["completed", "completed"]);
  }),
);

it.effect.each(faults)("stops in time, though the end of a turn is not saved: it %s", ([, fault]) =>
  Effect.gen(function* () {
    const { engine, scope, id } = yield* world(fault, "turn.ended", Infinity);
    yield* endOf(engine.send(id, message));
    yield* pass(300);
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), {
      startImmediately: true,
    });
    yield* pass(15);
    expect(closing.pollUnsafe()).toMatchObject({ _tag: "Success" });
  }),
);

it.effect.each([false, true])(
  "stops before its host kills it, though a harness does not. Somebody had stopped the turn: %s",
  (isStopped) =>
    Effect.gen(function* () {
      const { engine, scope, id, prompts, ends } = yield* world(Effect.never, "image", 0);
      yield* endOf(engine.send(id, { ...message, text: "for ever" }));
      // The message is saved before the harness hears it.
      while (!prompts.length) yield* pass(5);
      if (isStopped) yield* engine.interrupt(id);
      const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), {
        startImmediately: true,
      });
      let seconds = 0;
      for (; !closing.pollUnsafe(); seconds += 1) {
        yield* TestClock.withLive(Effect.sleep("10 millis"));
        yield* TestClock.adjust("1 second");
      }
      expect(seconds).toBeLessThan(8);
      expect(yield* ends).toHaveLength(1);
    }),
);

it.effect("gives up the end of a turn whose conversation is gone", () =>
  Effect.gen(function* () {
    const { engine, store, id } = yield* world(Effect.fail(away), "turn.ended", Infinity);
    yield* endOf(engine.send(id, message));
    // Not through the engine, as when somebody else cleans up the database.
    yield* store.deleteConversation(id);
    expect(yield* endOf(engine.idle(id))).toMatchObject({ _tag: "Success" });
  }),
);

const places = [
  ["its turn", "turn.started"],
  ["its text", "item.completed"],
  ["its image", "image"],
] as const;
it.effect.each(
  places.flatMap(([part, place]) =>
    faults.map(([what, fault]) => [part, what, place, fault] as const),
  ),
)("accepts no message of which %s is not saved: the database %s", ([, , place, fault]) =>
  Effect.gen(function* () {
    const { engine, id, log, ends, prompts, settled } = yield* world(fault, place, 1);
    const asked = { ...message, images: [red] };
    expect(yield* endOf(engine.send(id, asked))).toMatchObject({ _tag: "Failure" });
    // At once, with what the page still has.
    expect(yield* endOf(engine.send(id, asked))).toMatchObject({ _tag: "Success" });
    yield* endOf(engine.idle(id));
    expect(prompts).toHaveLength(1);
    expect(JSON.stringify(yield* log).split("pay Ada")).toHaveLength(2);
    expect(yield* ends).toEqual(["failed", "completed"]);
    // The one that was refused costs nothing.
    expect(settled[0]).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  }),
);
