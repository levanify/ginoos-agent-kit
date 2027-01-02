/** What is due is looked after again and again, whatever goes wrong in one look. */
import { DatabaseUnavailable } from "@miso-agent-stack/database/effect";
import { Effect, Layer, References, Scope } from "effect";
import { TestClock } from "effect/testing";
import { expect, test } from "vitest";
import { makeAlarm } from "./alarm.ts";
import { goingLayer } from "./going.ts";
import { timeLayer } from "./time.ts";

const lost = new DatabaseUnavailable({ maybeSaved: false, reason: "ECONNREFUSED" }),
  mistake = Effect.die(new TypeError("Not expected"));
const services = Layer.provideMerge(Layer.mergeAll(timeLayer, goingLayer), TestClock.layer());
/** How often it looked within a quarter of an hour, where the first look or the first question goes wrong. */
async function looks(
  look: Effect.Effect<void>,
  next: Effect.Effect<undefined, DatabaseUnavailable>,
) {
  let looked = 0,
    asked = 0;
  // It is not closed, because closing waits for a look that never ends.
  const scope = Scope.makeUnsafe(),
    context = await Effect.runPromise(Layer.buildWithScope(services, scope));
  const work = Effect.gen(function* () {
    const alarm = yield* makeAlarm(
      Effect.suspend(() => (++looked === 1 ? look : Effect.void)),
      Effect.suspend(() => (++asked === 1 ? next : Effect.undefined)),
    );
    yield* alarm.soon;
    for (let minute = 0; minute < 15; minute++) yield* TestClock.adjust("1 minute");
  });
  await Effect.runPromise(
    work.pipe(
      Effect.provideContext(context),
      Effect.provideService(Scope.Scope, scope),
      Effect.provideService(References.MinimumLogLevel, "None"),
    ),
  );
  return looked;
}

test.each([
  ["a look ends in a mistake", mistake, Effect.undefined],
  ["a look is stopped", Effect.interrupt, Effect.undefined],
  ["a look never ends", Effect.never, Effect.undefined],
  ["a mistake hides what is due next", Effect.void, mistake],
  ["the database does not say what is due next", Effect.void, Effect.fail(lost)],
  ["nobody ever says what is due next", Effect.void, Effect.never],
])("the next look comes after %s", async (_, look, next) => {
  expect(await looks(look, next)).toBeGreaterThan(1);
});
