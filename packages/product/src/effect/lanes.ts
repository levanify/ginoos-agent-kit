/** One change at a time for one item, inside one process. What several servers share needs a lock of the database. */
import { Effect, Semaphore } from "effect";

export interface Lanes<K> {
  /** Runs it when everything that came before for this key is done. Whoever stops waiting leaves the line. */
  readonly in: <A, E, R>(key: K, work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** Holds several keys. Everybody takes them in the same order, so nobody waits for each other. */
  readonly inAll: <A, E, R>(
    keys: Iterable<K>,
    work: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  /** How many keys are in use now. */
  readonly size: () => number;
}

/** `atOnce` for a line that takes more than one. Work must not enter a lane that it is in already. */
export function makeLanes<K extends string | number>(atOnce = 1): Lanes<K> {
  const lanes = new Map<K, { readonly line: Semaphore.Semaphore; users: number }>();
  const enter = (key: K) =>
    Effect.sync(() => {
      const lane = lanes.get(key) ?? { line: Semaphore.makeUnsafe(atOnce), users: 0 };
      lane.users++;
      lanes.set(key, lane);
      return lane;
    });
  const inLane: Lanes<K>["in"] = (key, work) =>
    Effect.acquireUseRelease(
      enter(key),
      ({ line }) => line.withPermit(work),
      (lane) =>
        Effect.sync(() => {
          if (--lane.users === 0) lanes.delete(key);
        }),
    );
  return {
    in: inLane,
    inAll: (keys, work) =>
      [...new Set(keys)]
        .sort((a, b) => (a < b ? 1 : -1))
        .reduce((inner, key) => inLane(key, inner), work),
    size: () => lanes.size,
  };
}
