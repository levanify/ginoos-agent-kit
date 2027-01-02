/** The database with everything that keeps something in it. */
import { type Bucket, Database, Files, Jobs } from "@miso-agent-stack/database/effect";
import { Layer, type Redacted } from "effect";
import { projectsLayer } from "./projects.ts";
import { rendersLayer } from "./renders.ts";
import { MIGRATIONS } from "./schema.ts";
import { OLD } from "./sqlite.ts";
import { storeLayer } from "./store.ts";

export interface StoreOptions {
  /** `postgres://...`, a folder, `memory:`, or the SQLite file of a version up to 0.3.0. */
  readonly database: string | Redacted.Redacted;
  /** Most connections to a server at once. */
  readonly pool?: number | undefined;
  /** An old SQLite file that fills a new, empty database on a server. */
  readonly sqliteFile?: string | undefined;
  /** Where media and exports are kept. Without it, in the database. */
  readonly bucket?: Bucket | undefined;
}
/** Over a database that is open. */
export const storageOver = (bucket?: Bucket) =>
  Layer.mergeAll(storeLayer, rendersLayer).pipe(
    Layer.provideMerge(projectsLayer),
    Layer.provideMerge(Layer.mergeAll(Files.layer(bucket), Jobs.layer())),
  );
export const storage = ({ database, pool, sqliteFile, bucket }: StoreOptions) =>
  storageOver(bucket).pipe(
    Layer.provideMerge(
      Database.layer({
        ...{ url: database, name: "video", migrations: MIGRATIONS, pool },
        sqlite: { ...OLD, file: sqliteFile },
      }),
    ),
  );
