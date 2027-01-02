import { Effect } from "effect";
import { Database, type DatabaseService } from "./database.ts";

/**
 * In a transaction that works `as` this role: does this part with the rights of the connection again, for what the role
 * does not reach, such as a list of who may change something.
 */
export const asOwner =
  (role: string) =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Database, (db: Pick<DatabaseService, "run">) => {
      const become = (name: string) => db.run("SELECT set_config('role', $1, true)", [name]);
      return become("none").pipe(
        Effect.andThen(work),
        // Somebody could catch the failure and go on.
        Effect.onError(() => Effect.ignore(become(role))),
        Effect.tap(() => become(role)),
      );
    });
