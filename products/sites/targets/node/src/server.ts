import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  Blobs,
  Control,
  certain,
  chores,
  handle,
  logs,
  migrate,
  Outbound,
  Settings as PlatformSettings,
  platformLayer,
  SiteData,
  type Sql,
} from "@agent-sites/core";
import { repeating } from "@miso-agent-stack/database/effect";
import { serveWeb } from "@miso-agent-stack/product/effect/web-server";
import { Effect, Layer } from "effect";
import { fileBlobs } from "./blobs/files.ts";
import { outbound } from "./outbound.ts";
import { openPostgres } from "./postgres.ts";
import type { Settings } from "./settings.ts";
import { openSqlite } from "./sqlite.ts";

/**
 * Runs until its scope closes. Then it takes no new requests, lets those under way finish, stops what it does by
 * itself, sends what agents did, and closes the database.
 */
export const startServer = Effect.fn("startServer")(function* (settings: Settings) {
  mkdirSync(settings.dataDir, { recursive: true });
  const services = yield* Layer.build(serverLayer(settings));
  const start = Effect.gen(function* () {
    yield* keepUp;
    return yield* serveWeb(handle, {
      ...{ port: settings.port, trustProxy: settings.trustProxy },
      scheme: settings.config.appOrigin.startsWith("https:") ? "https:" : "http:",
      // As long as an upload link lasts: five minutes cut off a large site on a slow line.
      longestRequest: "15 minutes",
      // Docker kills a container ten seconds after asking it to stop, and there is more to end than this.
      lastAnswers: "3 seconds",
    }).pipe(Effect.catchTag("CannotListen", ({ cause }) => Effect.die(cause)));
  });
  return yield* Effect.provide(start, services);
});

/** Everything that requests and the chores need. */
const serverLayer = (settings: Settings) =>
  platformLayer.pipe(
    Layer.provideMerge(Layer.succeed(PlatformSettings, settings.config)),
    Layer.provideMerge(settings.people),
    Layer.provideMerge(
      Layer.mergeAll(
        databaseLayer(settings),
        Layer.effect(Blobs, openBlobs(settings)),
        Layer.succeed(Outbound, outbound),
      ),
    ),
    Layer.provideMerge(logs),
  );

/**
 * The next round begins a minute after the last one has ended, so they never overlap. 20 sources, four at a time, may
 * each take the five minutes of their lease, and then a round has to end.
 */
export const keepUp = Effect.forEach(
  chores,
  ({ name, work }) => repeating(name, { every: "1 minute", longest: "30 minutes" }, work),
  { concurrency: 1, discard: true },
);

/** Sites and documents share one database here. Safe to run from several servers at once. */
export const migrateAll = (db: Sql) =>
  Effect.andThen(migrate(db, "control"), migrate(db, "site_data"));

const databaseLayer = (settings: Settings) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const db = yield* openDatabase(settings);
      yield* migrateAll(db);
      return Layer.merge(Layer.succeed(Control, db), Layer.succeed(SiteData, { of: () => db }));
    }),
  );

const openDatabase = ({ databaseUrl, databasePool, dataDir }: Settings) =>
  databaseUrl
    ? openPostgres(databaseUrl, { max: databasePool })
    : openSqlite(join(dataDir, "agent-sites.db"));

// Loaded when used: most servers do not need the Azure SDK.
const openBlobs = Effect.fnUntraced(function* ({ blobs, dataDir }: Settings) {
  switch (blobs.kind) {
    case "files":
      return fileBlobs(join(dataDir, "blobs"));
    case "s3": {
      const { awsCredentials, s3Blobs } = yield* certain(() => import("./blobs/s3.ts"));
      const credentials = yield* awsCredentials(blobs.account);
      return s3Blobs(blobs, credentials);
    }
    case "azure": {
      const { azureBlobs } = yield* certain(() => import("./blobs/azure.ts"));
      return yield* azureBlobs(blobs.account, blobs.container);
    }
  }
});
