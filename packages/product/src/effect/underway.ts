/** What is at work, so that an end can wait for it: first nothing new, then what is under way, and then the rest closes. */
import { Context, Duration } from "effect";

/** Hosts kill a program ten seconds after they asked it to stop. */
export const LONGEST_STOP = Duration.seconds(8);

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
  return {
    start(work) {
      if (isEnding) return undefined;
      const done = work(cut.signal);
      const leave = () => all.delete(done);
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
