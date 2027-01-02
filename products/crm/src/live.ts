/** Puts the services together. The programs differ in where the data is and who the people are. */
import { existsSync } from "node:fs";
import { layer as peopleLayer } from "@agent-access/client/effect";
import { Database, DatabaseNotOpened } from "@miso-agent-stack/database/effect";
import { Effect, Layer, type Redacted } from "effect";
import { crmLayer } from "./crm.ts";
import { directoryLocal, directoryLayer } from "./directory.ts";
import { MIGRATIONS } from "./migrations.ts";
import { accessDoor, localDoor } from "./people.ts";
import { readPlace } from "./settings.ts";
import { SQLITE } from "./sqlite.ts";
import { storedLayer } from "./stored.ts";

/** Where versions before v0.4 had their data. */
const OLD = "data/crm.sqlite";
/** Whether something is there, or the data of an old file that moved and may be gone since. */
const isThere = (path: string) => existsSync(path) || existsSync(`${path}.postgres`);

export interface Place {
  /** A server, a folder, `memory:` or the SQLite file of an earlier version. */
  readonly url: string | Redacted.Redacted;
  /** Most connections to a server. */
  readonly pool?: number | undefined;
  /** Fills a new database on a server from the SQLite file of an earlier version. */
  readonly file?: string | undefined;
  /** Starts from a copy that `pnpm backup` made. */
  readonly start?: Blob | undefined;
}
export const databaseAt = ({ url, pool, file, start }: Place) =>
  Database.layer({
    ...{ url, pool, start },
    ...{ name: "crm", migrations: MIGRATIONS, sqlite: { ...SQLITE, file } },
  });
/** The database that the settings name. A misspelled path makes no new one if `create` is false. */
export const databaseHere = ({ create = true } = {}) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { database, local } = yield* readPlace();
      const { url, pool, file } = database;
      if (url) return databaseAt({ url, pool, file });
      const path = local ?? (isThere(OLD) ? OLD : "data/crm");
      if (!create && !isThere(path))
        return yield* new DatabaseNotOpened({
          message: `There is no database at ${path}`,
        });
      return databaseAt({ url: path });
    }),
  );

/** Everything over a database, without Agent Access. */
export const alone = localDoor.pipe(
  Layer.provideMerge(crmLayer),
  Layer.provideMerge(directoryLocal),
  Layer.provideMerge(storedLayer),
);
/** Everything over a database and the people of Agent Access. */
export const together = (origin: string) =>
  accessDoor(origin).pipe(
    Layer.provideMerge(crmLayer),
    Layer.provideMerge(directoryLayer),
    Layer.provideMerge(storedLayer),
  );
/** What Agent Access has to know about this CRM. */
export const peopleAt = (origin: string) =>
  peopleLayer({
    ...{ project: "crm", origin, resource: `${origin}/mcp` },
    scopes: ["read", "write"],
  });
