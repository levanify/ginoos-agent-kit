/** An open database for programs with promises, such as the pilot of Agent Kit. src/http.ts serves it. */
import type { Database as Open } from "@agent-kit/database/effect";
import { bridge } from "@agent-kit/product/effect";
import { Effect, Layer } from "effect";
import { databaseAt, type Place } from "./live.ts";
import { Stored } from "./stored.ts";

const layerOf = (place: Place) =>
  Stored.layer.pipe(Layer.provideMerge(databaseAt(place)));
type Holds = Stored | Open;

export class Database {
  readonly #bridge;
  #isClosed = false;
  private constructor(place: Place) {
    this.#bridge = bridge(layerOf(place));
  }
  /** `url` is a server, a folder, `memory:` or the SQLite file of an earlier version. */
  static open(
    url: string,
    options: Omit<Place, "url"> = {},
  ): Promise<Database> {
    const database = new Database({ ...options, url });
    return database.run(Effect.succeed(database));
  }
  /** What works with this database. */
  run<A, E>(work: Effect.Effect<A, E, Holds>): Promise<A> {
    return this.#bridge.run(work);
  }
  /** Whether somebody called `close`. What began before can still be under way. */
  get isClosed(): boolean {
    return this.#isClosed;
  }
  /** Takes nothing new, waits for what began, and closes. */
  close(): Promise<void> {
    this.#isClosed = true;
    return this.#bridge.close();
  }
}
