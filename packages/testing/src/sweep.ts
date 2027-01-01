/** Stops a piece of work at each of its steps, and then does it again. */
import { Cause, type Duration, Effect, Exit, Fiber, Scheduler } from "effect";

export interface Sweep<World, A, E, R> {
  /** A fresh start for each round: a new item, or a new database. */
  readonly start: Effect.Effect<World, E, R>;
  /** What is stopped. The second time it is the same, as when somebody tries again: give it the same ID. */
  readonly work: (world: World) => Effect.Effect<A, E, R>;
  /** What has to be true after it was stopped and done again. It fails the test by an error, such as that of `assert`. */
  readonly check: (world: World, round: Round<A>) => Effect.Effect<unknown, E, R>;
  /** At most so many rounds. All places where the work waits come first, and the others are spread evenly. */
  readonly most?: number;
  /** Then the second time hangs, for example because something is still locked. Ten seconds if not given. */
  readonly longest?: Duration.Input;
}
export interface Round<A> {
  /** Such as `before step 12 of 80`. */
  readonly where: string;
  /** What the work gave when it was done again. */
  readonly answer: A;
  /** It was so far that it ended well, although somebody stopped it. */
  readonly wasDone: boolean;
}
export interface Swept {
  /** How many steps the work has, and at how many of them it was stopped. */
  readonly steps: number;
  readonly rounds: number;
}

interface Place {
  readonly step: number;
  /** `during`: what the step asked for is on its way, such as a statement to the database. */
  readonly when: "before" | "during";
}
/** Counts the steps of all fibers that work in it, and calls `at` before each. */
class Steps extends Scheduler.MixedScheduler {
  readonly #at: (step: number) => void;
  #step = 0;
  constructor(at: (step: number) => void) {
    super();
    this.#at = at;
  }
  override shouldYield(fiber: Fiber.Fiber<unknown, unknown>): boolean {
    this.#at(this.#step);
    this.#step += 1;
    return super.shouldYield(fiber);
  }
}
const counted = <A, E, R>(work: Effect.Effect<A, E, R>, at: (step: number) => void) =>
  Effect.provideService(work, Scheduler.Scheduler, new Steps(at));

/** Where the work can be stopped: before each step, and while it waits. */
const placesOf = Effect.fnUntraced(function* <A, E, R>(work: Effect.Effect<A, E, R>) {
  let steps = 0;
  const waits = new Set<number>();
  let isSameTurn = true;
  yield* counted(work, (step) => {
    // Something else ran since the last step, so that one waited.
    if (!isSameTurn) waits.add(step);
    isSameTurn = true;
    queueMicrotask(() => {
      isSameTurn = false;
    });
    steps = step + 1;
  });
  return { steps, waits };
});
function chosen(steps: number, waits: ReadonlySet<number>, most: number): Place[] {
  const atWaits = [...waits].flatMap((step): Place[] => [
    { step: step - 1, when: "before" },
    { step: step - 1, when: "during" },
    { step, when: "before" },
  ]);
  const places = new Map(atWaits.map((place) => [`${place.step} ${place.when}`, place]));
  const left = Math.max(0, Math.min(most - places.size, steps));
  for (let at = 0; at < left; at += 1) {
    const step = Math.floor((at * steps) / left);
    places.set(`${step} before`, { step, when: "before" });
  }
  return [...places.values()].toSorted((a, b) => a.step - b.step);
}

/**
 * Does the work once to count its steps. Then, for each place, it starts afresh, stops the work there, does it again and
 * checks. So a change that is half done, a lock that stays or an answer that is wrong the second time shows up:
 *
 *   yield* sweep({ start: newNote, work: (note) => share(note, "bob"), check: (note) => sharedOnce(note) });
 */
export const sweep = Effect.fnUntraced(function* <World, A, E, R>({
  start,
  work,
  check,
  most = 200,
  longest = "10 seconds",
}: Sweep<World, A, E, R>) {
  const { steps, waits } = yield* placesOf(work(yield* start));
  const places = chosen(steps, waits, most);
  for (const { step, when } of places) {
    const where = `${when} step ${step + 1} of ${steps}`;
    const wrong = (what: string, cause: Cause.Cause<unknown>) =>
      Effect.die(
        new Error(`Stopped ${where}: ${what}\n${Cause.pretty(cause)}`, {
          cause: Cause.squash(cause),
        }),
      );
    const world = yield* start;
    let stop = () => {};
    const first = yield* Effect.forkChild(
      counted(work(world), (now) => {
        if (now !== step) return;
        if (when === "before") stop();
        else queueMicrotask(stop);
      }),
      { startImmediately: false },
    );
    stop = () => first.interruptUnsafe();
    const ended = yield* Fiber.await(first);
    if (Exit.isFailure(ended) && !Cause.hasInterrupts(ended.cause))
      return yield* wrong("it failed by itself, and not because it was stopped.", ended.cause);
    const again = yield* Effect.exit(Effect.timeout(work(world), longest));
    if (Exit.isFailure(again)) return yield* wrong("it does not work again.", again.cause);
    const round = { where, answer: again.value, wasDone: Exit.isSuccess(ended) };
    const checked = yield* Effect.exit(check(world, round));
    if (Exit.isFailure(checked)) return yield* wrong("what is there is wrong.", checked.cause);
  }
  return { steps, rounds: places.length } satisfies Swept;
});
