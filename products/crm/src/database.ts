/** An open database for programs with promises, such as the pilot of Agent Kit. src/http.ts serves it. */
import type { Database as Open } from "@agent-kit/database/effect";
import { type Effect, Layer, ManagedRuntime } from "effect";
import { databaseAt, type Place } from "./live.ts";
import { Stored } from "./stored.ts";

const layerOf = (place: Place) =>
  Stored.layer.pipe(Layer.provideMerge(databaseAt(place)));
type Holds = Stored | Open;

export class Database {
  readonly #runtime;
  private constructor(place: Place) {
    this.#runtime = ManagedRuntime.make(layerOf(place));
  }
  /** `url` is a server, a folder, `memory:` or the SQLite file of an earlier version. */
  static open(
    url: string,
    options: Omit<Place, "url"> = {},
  ): Promise<Database> {
    const database = new Database({ ...options, url });
    return database.#runtime.context().then(() => database);
  }
  /** What works with this database. */
  run<A, E>(work: Effect.Effect<A, E, Holds>): Promise<A> {
    return this.#runtime.runPromise(work);
  }
  close(): Promise<void> {
    return this.#runtime.dispose();
  }
}
