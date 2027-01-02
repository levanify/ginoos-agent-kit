/** What is at work, so that an end can wait for it: first nothing new, then what is under way, and then the rest closes. */
import { Clock, Context, Duration, Effect, Layer } from "effect";
import type { Refusal } from "./errors.ts";

/** Hosts kill a program ten seconds after they asked it to stop. */
export const LONGEST_STOP = Duration.seconds(8);
/**
 * How long a server keeps a connection that asks nothing: longer than a load balancer does (240 s on Azure, and in
 * infra/aws of Sites). With the 5 seconds of Node it now and then sends a request on one that we are closing, and
 * answers 502. When the server stops, they close at once.
 */
export const LONGEST_IDLE = Duration.seconds(250);

/** For what was let in and did not end in time. Only what was never let in may say "try again". */
export const STOPPED: Refusal = {
  ...{ _tag: "Stopped", status: 503, code: "stopped" },
  message: "The server stopped before this was done. It may have been saved.",
};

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
    // It stays the clock that was there in all but this.
    const quiet: unknown = Object.create(clock, { sleep: { value: sleep, enumerable: true } });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.create` does not say what it makes
    return quiet as Clock.Clock;
  }),
);

export interface Entry {
  /** It had its time. */
  readonly cut: AbortSignal;
  /** Still counted, but a program that is done does not live on for it, such as for a body that nobody reads. */
  readonly rest: () => void;
  readonly leave: () => void;
}
export interface AtWork {
  /** Undefined when nothing new is taken. `leftBehind` is called when nobody waits for it any longer. */
  readonly enter: (leftBehind: () => void) => Entry | undefined;
  readonly isEnding: () => boolean;
  /** Takes nothing new, and is done when all that began has ended or had this long. */
  readonly end: (longest: Duration.Input) => Promise<void>;
  /** Fulfilled when nothing is at work after the end began. */
  readonly isEmpty: Promise<void>;
  /** Gives up what goes on although it was cut, and says how much that is. */
  readonly leaveBehind: () => number;
  /** With the log that the program gave to its web handler. The bridge itself knows only that of its layer. */
  told?: Context.Context<never>;
}
/** Whether it was done in time. */
export function within(work: Promise<unknown>, longest: Duration.Input): Promise<boolean> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const time = new Promise<false>((resolve) => {
    late = setTimeout(() => resolve(false), Duration.toMillis(longest));
  });
  return Promise.race([work.then(() => true), time]).finally(() => clearTimeout(late));
}
export function makeAtWork(): AtWork {
  const all = new Map<Entry, () => void>();
  const holding = new Set<Entry>();
  const cut = new AbortController();
  const empty = Promise.withResolvers<void>();
  let isEnding = false;
  let letGo = () => {};
  const rest = (entry: Entry) => {
    if (holding.delete(entry) && !holding.size) letGo();
  };
  const leave = (entry: Entry) => {
    rest(entry);
    all.delete(entry);
    if (isEnding && !all.size) empty.resolve();
  };
  return {
    enter(leftBehind) {
      if (isEnding) return undefined;
      const entry: Entry = {
        cut: cut.signal,
        rest: () => rest(entry),
        leave: () => leave(entry),
      };
      if (!holding.size) letGo = hold();
      holding.add(entry);
      all.set(entry, leftBehind);
      return entry;
    },
    isEnding: () => isEnding,
    isEmpty: empty.promise,
    async end(longest) {
      isEnding = true;
      if (!all.size) empty.resolve();
      if (!all.size || (await within(empty.promise, longest))) return;
      cut.abort();
    },
    leaveBehind() {
      const left = [...all];
      for (const [entry, leftBehind] of left) {
        leave(entry);
        leftBehind();
      }
      return left.length;
    },
  };
}
/** What one request is answered when it is cut, from when its handler knows that. An agent waits for the ID of its call. */
export interface IfCut {
  answer?: (no: Refusal) => Response;
}
export const IfCut = Context.Reference<IfCut | null>("@miso-agent-stack/product/IfCut", {
  defaultValue: () => null,
});
/** Of the bridge that this runs in. Elsewhere, whoever opened it says when it ends. */
export const Underway = Context.Reference<AtWork | null>("@miso-agent-stack/product/Underway", {
  defaultValue: () => null,
});
