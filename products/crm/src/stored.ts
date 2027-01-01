/** There is no other way to read or change what is stored. */
import {
  Database,
  type DatabaseError,
  DatabaseErrors,
  type Scoped,
} from "@agent-kit/database/effect";
import { Context, Effect, Layer } from "effect";
import { ORGANIZATION, ROLE } from "./migrations.ts";
import type { OrganizationId } from "./session.ts";

/**
 * The rows of one organization. SQL names the organization it is about, which is always `$1`, and the values that
 * are given stand from `$2` on. One that asks for others finds nothing, because of the rules in src/migrations.ts.
 */
export type Rows = Scoped;
type Work<T, E, R> = (rows: Rows) => Effect.Effect<T, E, R>;
/** The database is ours. When it fails, that is nothing that a caller can correct. */
type Done<T, E, R> = Effect.Effect<
  T,
  Exclude<E, DatabaseError>,
  Exclude<R, Database>
>;
export interface Organization {
  /**
   * Waits for nobody, and cannot write. Another request can write between two statements here, and the second one
   * then sees it.
   */
  readonly read: <T, E, R>(work: Work<T, E, R>) => Done<T, E, R>;
  /** All of it or nothing, one after the other in each organization. So what it read stays true until it ends. */
  readonly write: <T, E, R>(work: Work<T, E, R>) => Done<T, E, R>;
}
const isDatabaseError = (error: unknown): error is DatabaseError =>
  DatabaseErrors.some((Class) => error instanceof Class);

export class Stored extends Context.Service<
  Stored,
  { readonly of: (organization: OrganizationId) => Organization }
>()("crm/Stored") {
  static readonly layer = Layer.effect(
    Stored,
    Effect.gen(function* () {
      const db = yield* Database;
      const transaction = <T, E, R>(
        organization: OrganizationId,
        work: Work<T, E, R>,
        options: { readonly lock?: string; readonly readOnly?: true },
      ): Done<T, E, R> => {
        const { lock, readOnly } = options;
        const settings = {
          [ORGANIZATION]: organization,
          ...(readOnly && { transaction_read_only: "on" }),
        };
        const rows = Database.about(organization);
        return db
          .transaction(Effect.flatMap(rows, work), {
            lock,
            as: { role: ROLE, settings },
          })
          .pipe(
            Effect.catchIf(isDatabaseError, (error) => Effect.die(error)),
            Effect.provideService(Database, db),
          );
      };
      return Stored.of({
        of: (organization) => ({
          read: (work) => transaction(organization, work, { readOnly: true }),
          write: (work) =>
            transaction(organization, work, {
              lock: `organization:${organization}`,
            }),
        }),
      });
    }),
  );
}
