/** Lanes, settings, IDs and the bridge. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Config, Context, Deferred, Effect, Fiber, Layer, Schema } from "effect";
import {
  type Anywhere,
  action,
  bridge,
  Ids,
  makeLanes,
  NotFound,
  newId,
  settings,
} from "../src/effect/index.ts";

test("a lane does one thing at a time for its key, and leaves nothing behind", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const lanes = makeLanes<string>();
      const gate = yield* Deferred.make<void>();
      const done: string[] = [];
      const work = (name: string) => Effect.sync(() => void done.push(name));
      const first = yield* Effect.forkChild(
        lanes.in("a", Effect.andThen(Deferred.await(gate), work("first"))),
      );
      yield* Effect.yieldNow;
      const waits = yield* Effect.forkChild(lanes.in("a", work("gave up")));
      const both = yield* Effect.forkChild(lanes.inAll(["a", "b", "a"], work("both")));
      yield* lanes.in("c", work("other key"));
      yield* Fiber.interrupt(waits);
      assert.deepEqual(done, ["other key"]);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(first);
      yield* Fiber.join(both);
      assert.deepEqual(done, ["other key", "first", "both"]);
      yield* Effect.exit(lanes.in("a", Effect.die("broken")));
      assert.equal(lanes.size(), 0);
    }),
  ));

const read = settings({
  port: Config.Port("PORT").pipe(Config.withDefault(4700)),
  ownerKey: Config.Redacted("OWNER_KEY"),
  origin: Config.option(Config.URL("ORIGIN")),
});
test("settings name everything that is wrong at once, and no value", async () => {
  const { port, origin } = await Effect.runPromise(read({ OWNER_KEY: "secret", ORIGIN: "" }));
  assert.equal(port, 4700);
  assert.equal(origin._tag, "None");
  const wrong = await Effect.runPromise(Effect.flip(read({ PORT: "99999999", ORIGIN: "hidden" })));
  assert.deepEqual(wrong.names, ["PORT", "OWNER_KEY", "ORIGIN"]);
  assert.deepEqual(wrong.message.split("\n"), [
    "Correct these settings:",
    "- PORT: Expected a value between 1 and 65535",
    "- OWNER_KEY: It is missing",
    "- ORIGIN: Expected a valid URL string",
  ]);
  assert.doesNotMatch(wrong.message, /hidden|99999999/);
});

test("the bridge gives promises, with the same errors, and closes what it opened", async () => {
  class Store extends Context.Service<Store, { readonly name: string }>()(
    "@miso-agent-stack/product/test/parts.test/Store",
  ) {}
  let closed = false;
  const layer = Layer.effect(
    Store,
    Effect.acquireRelease(Effect.succeed({ name: "one" }), () =>
      Effect.sync(() => {
        closed = true;
      }),
    ),
  );
  class Old extends Error {}
  const { run, close } = bridge(layer);
  assert.equal(await run(Effect.map(Store, ({ name }) => name)), "one");
  const error = new NotFound({ message: "No." });
  await assert.rejects(run(Effect.fail(error)), (given) => given === error);
  const other = bridge(layer, { rejects: () => new Old("No.") });
  await assert.rejects(other.run(Effect.fail(error)), Old);
  await close();
  assert.ok(closed);
});

test("a test knows the new IDs before", async () => {
  assert.match(await Effect.runPromise(newId), /^[0-9a-f-]{36}$/);
  const known = Effect.provideService(newId, Ids, Effect.succeed("n_1"));
  assert.equal(await Effect.runPromise(known), "n_1");
});

test("an action does not list the errors of the database, and they keep their status", async () => {
  const busy: Anywhere = Object.assign(new Error("Busy."), {
    ...{ _tag: "LockTimeout", status: 503, code: "busy", anywhere: true as const },
  });
  const { run } = action({
    ...{ name: "read", description: "Read.", scope: "read" },
    ...{ input: {}, answer: Schema.Struct({}), errors: [] },
    run: () => Effect.fail(busy),
  });
  assert.equal(await Effect.runPromise(Effect.flip(run({}))), busy);
});
