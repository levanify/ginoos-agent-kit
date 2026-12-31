/** For work in the background, which nobody waits for. A program that has nothing else to do ends, although it did not close. */
import { Clock, Context, Duration, Effect, Layer } from "effect";
import { LONGEST_CLOCK } from "../waiting.ts";

const usual = Context.get(Context.empty(), Clock.Clock);
const sleep = (millis: number): Effect.Effect<void> => {
  if (millis <= 0) return Effect.yieldNow;
  if (millis > LONGEST_CLOCK)
    return Effect.andThen(sleep(LONGEST_CLOCK), () => sleep(millis - LONGEST_CLOCK));
  return Effect.callback<void>((resume) => {
    const timer = setTimeout(() => resume(Effect.void), millis);
    timer.unref();
    return Effect.sync(() => clearTimeout(timer));
  });
};
const quiet: Clock.Clock = {
  currentTimeMillisUnsafe: () => usual.currentTimeMillisUnsafe(),
  currentTimeMillis: usual.currentTimeMillis,
  currentTimeNanosUnsafe: () => usual.currentTimeNanosUnsafe(),
  currentTimeNanos: usual.currentTimeNanos,
  monotonicTimeNanosUnsafe: () => usual.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: usual.monotonicTimeNanos,
  sleep: (duration) => sleep(Duration.toMillis(duration)),
};
/** The clock whose sleep does not keep the process alive. A test keeps the clock that it has given. */
export const quietClock = Effect.map(Clock.Clock, (clock) => (clock === usual ? quiet : clock));
/** What this layer does in the background uses that clock. */
export const quietly = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
  Layer.provide(layer, Layer.effect(Clock.Clock, quietClock));

/** Keeps the process alive until `letGo`, whatever the work in between waits for. */
export function holdProcess(): () => void {
  const timer = setInterval(() => {}, LONGEST_CLOCK);
  return () => clearInterval(timer);
}
