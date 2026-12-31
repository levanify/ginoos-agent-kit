/** What is at work, so that an end can wait for it: first nothing new, then what is under way, and then the rest closes. */
import { Clock, Context, Duration, Effect, Layer } from "effect";

/** Hosts kill a program ten seconds after they asked it to stop. */
export const LONGEST_STOP = Duration.seconds(8);

const A_DAY = Duration.toMillis("1 day");
/** Keeps the program alive until it is let go. Work that only sleeps would not. */
export function hold(): () => void {
  const timer = setInterval(() => {}, A_DAY);
  return () => clearInterval(timer);
}
/**
 * For what a layer starts by itself, such as a loop that looks for work each second: a program that is done does not
 * live on for its next round.
 */
export const quietClock = Layer.effect(
  Clock.Clock,
  Effect.map(Clock.Clock, (clock): Clock.Clock => {
    const sleep = (duration: Duration.Duration): Effect.Effect<void> => {
      if (Duration.toMillis(duration) <= 0) return clock.sleep(duration);
      const longest = Duration.min(duration, Duration.millis(A_DAY));
      const rest = Duration.subtract(duration, longest);
      return Effect.callback<void>((resume) => {
        const timer = setTimeout(
          () => resume(Duration.isZero(rest) ? Effect.void : sleep(rest)),
          Duration.toMillis(longest),
        );
        // Node and Bun have it. Elsewhere a timer keeps nothing alive.
        if (typeof timer === "object") (timer as { unref?: () => void }).unref?.();
        return Effect.sync(() => clearTimeout(timer));
      });
    };
    return Object.assign(Object.create(clock), { sleep });
  }),
);

export interface AtWork {
  /** Starts it, or gives undefined when nothing new is taken. `cut` says that it had its time. */
  readonly start: <A>(work: (cut: AbortSignal) => Promise<A>) => Promise<A> | undefined;
  readonly isEnding: () => boolean;
  /** Takes nothing new, and is done when all that began has ended or had this long. */
  readonly end: (longest: Duration.Input) => Promise<void>;
}
export function makeAtWork(): AtWork {
  const all = new Set<Promise<unknown>>();
  const cut = new AbortController();
  let isEnding = false;
  let letGo = () => {};
  return {
    start(work) {
      if (isEnding) return undefined;
      const done = work(cut.signal);
      const leave = () => {
        all.delete(done);
        if (!all.size) letGo();
      };
      if (!all.size) letGo = hold();
      all.add(done);
      done.then(leave, leave);
      return done;
    },
    isEnding: () => isEnding,
    async end(longest) {
      isEnding = true;
      if (!all.size) return;
      let late: ReturnType<typeof setTimeout> | undefined;
      const time = new Promise((resolve) => {
        late = setTimeout(resolve, Duration.toMillis(longest));
      });
      await Promise.race([Promise.allSettled(all), time]);
      clearTimeout(late);
      cut.abort();
    },
  };
}
/** Of the bridge that this runs in. Elsewhere, whoever opened it says when it ends. */
export const Underway = Context.Reference<AtWork | null>("@agent-kit/product/Underway", {
  defaultValue: () => null,
});
