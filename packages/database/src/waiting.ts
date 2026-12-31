/** Clocks, and the line for the connections of a server. */

/** A clock that is set to more than this rings at once. */
export const LONGEST_CLOCK = 2 ** 31 - 1;
/** Gives what stops the clock. */
export function after(milliseconds: number, then: () => void): () => void {
  const late = setTimeout(then, milliseconds);
  late.unref();
  return () => clearTimeout(late);
}

/** What somebody who asks for a connection can do while none is free. */
export interface Wait {
  /** Leaves the line. */
  readonly signal?: AbortSignal | undefined;
  /** Hears when the wait begins and ends, because it does not count in the time that a statement may take. */
  readonly isWaiting?: ((is: boolean) => void) | undefined;
}
/** The words of `pg`, which products know. */
export const waitedTooLong = () => new Error("timeout exceeded when trying to connect");

interface Waiting {
  /** When it asked. */
  readonly since: number;
  readonly go: () => void;
  readonly fail: (error: unknown) => void;
}

/**
 * One place for each connection of the pool, given in the order of asking. `pg` has a line of its own, but one limit for
 * two things: a pool that is full, and a server that does not answer. With a place there is always room in the pool, so
 * its limit is only about the server.
 */
export class Places {
  #free: number;
  readonly #patience: number;
  readonly #line = new Set<Waiting>();
  constructor(places: number, patience: number) {
    this.#free = places;
    this.#patience = patience;
  }
  take({ signal, isWaiting }: Wait = {}): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.#free > 0) {
      this.#free--;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const leave = () => {
        this.#line.delete(me);
        signal?.removeEventListener("abort", stop);
        ring();
        isWaiting?.(false);
      };
      const me: Waiting = {
        since: performance.now(),
        go: () => {
          leave();
          resolve();
        },
        fail: (error) => {
          leave();
          reject(error);
        },
      };
      const stop = () => me.fail(signal?.reason);
      const late = () => me.fail(waitedTooLong());
      const ring = this.#patience > LONGEST_CLOCK ? () => {} : after(this.#patience, late);
      signal?.addEventListener("abort", stop);
      this.#line.add(me);
      isWaiting?.(true);
    });
  }
  /** Goes to the first in the line. */
  give(): void {
    const [next] = this.#line;
    if (next) next.go();
    else this.#free++;
  }
  /** Tells those who asked before this moment that they wait for nothing. All of them, if not given. */
  refuse(error: Error, before = Number.POSITIVE_INFINITY): void {
    for (const each of [...this.#line]) if (each.since < before) each.fail(error);
  }
}
