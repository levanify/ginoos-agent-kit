/**
 * Opens each product of this repository inside this process: without a server, and without a model. The data is in
 * memory, or in `folder`. `people` is Agent Access, or its stand-in. Kanban and CRM are their build, the others their source.
 * Office needs containers, so `run.ts` starts it. Harness is no product behind Kit: see `links.mjs`.
 */
import { join, resolve } from "node:path";
import { layerFrom } from "@agent-access/client/effect";
import { ConfigProvider, Effect, Layer, ManagedRuntime } from "effect";

const top = resolve(import.meta.dirname, "../products");

export const open = {
  async tables({ origin, people }) {
    const { createTables, openStore } =
      await import("../products/tables/packages/server/src/index.ts");
    const database = await openStore({ url: "memory:" });
    const { app, close } = createTables({ people, database, origin });
    return { app, stop: close };
  },
  async whiteboard({ origin, people }) {
    const { createWhiteboard } =
      await import("../products/whiteboard/packages/server/src/index.ts");
    const { app, close } = await createWhiteboard({ people, database: "memory:", origin });
    return { app, stop: close };
  },
  async video({ origin, people }) {
    const { createVideo } = await import("../products/video/src/server.ts");
    const { app, close } = await createVideo({ people, database: "memory:", origin });
    return { app, stop: close };
  },
  /** With one brain of the organization, because the tools work on one. */
  async brain({ origin, people, person, organization }) {
    const { createApp, createBrain, openDb } = await import("../products/brain/src/index.ts");
    const db = await openDb("memory:");
    await createBrain(db, await people.identity(person), { name: "Research", organization });
    const models = { organiser: null, embedder: null };
    const app = await createApp({ db, models, origin, people, webDir: join(top, "brain/web") });
    return { app, stop: () => db.close() };
  },
  async memory({ origin, people }) {
    const { createApp, Service } = await import("../products/memory/src/server/index.ts");
    const service = await Service.open({ database: "memory:", people });
    const app = await createApp({ service, origin, people, webDir: join(top, "memory/web") });
    return { app, service, stop: () => service.close() };
  },
  async kanban({ origin, people }) {
    const { application } = await import("../products/kanban/dist/http.js");
    const { Kanban } = await import("../products/kanban/dist/index.js");
    const board = await Kanban.open("memory:");
    return { app: application(board, people, origin), stop: () => board.close() };
  },
  async crm({ origin, people }) {
    const { application } = await import("../products/crm/dist/src/http.js");
    const { Database } = await import("../products/crm/dist/src/database.js");
    const db = await Database.open("memory:");
    return { app: application(db, origin, people), stop: () => db.close() };
  },
  async sites({ origin, people, folder }) {
    const { handle, platformLayer, providerOf, readConfig, ...ports } =
      await import("../products/sites/packages/core/src/index.ts");
    const { migrateAll } = await import("../products/sites/targets/node/src/server.ts");
    const { openSqlite } = await import("../products/sites/targets/node/src/sqlite.ts");
    const { fileBlobs } = await import("../products/sites/targets/node/src/blobs/files.ts");
    const { createOutbound } = await import("../products/sites/targets/node/src/outbound.ts");
    const settings = providerOf({
      ...{ APP_ORIGIN: origin, SITES_HOST: "sites.test" },
      MASTER_KEY: Buffer.alloc(32).toString("base64"),
    });
    const database = Layer.unwrap(
      Effect.gen(function* () {
        const db = yield* openSqlite(join(folder, "sites.db"));
        yield* migrateAll(db);
        return Layer.merge(
          Layer.succeed(ports.Control, db),
          Layer.succeed(ports.SiteData, { of: () => db }),
        );
      }),
    );
    const config = readConfig({ production: false }).pipe(
      Effect.provide(ConfigProvider.layer(settings)),
    );
    const runtime = ManagedRuntime.make(
      platformLayer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            database,
            layerFrom(people),
            Layer.effect(ports.Settings, config),
            Layer.succeed(ports.Blobs, fileBlobs(join(folder, "sites"))),
            Layer.succeed(ports.Outbound, createOutbound()),
          ),
        ),
      ),
    );
    return {
      app: { fetch: (request) => runtime.runPromise(handle(request)) },
      stop: () => runtime.dispose(),
    };
  },
};
