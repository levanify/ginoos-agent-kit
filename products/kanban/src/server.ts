#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { layer, layerJustMe, People } from "@agent-access/client/effect";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { Clock, Console, Effect, Layer, Option, Redacted } from "effect";
import { Boards } from "./boards.js";
import { demoBoard } from "./demo.js";
import { kanbanApp } from "./edge.js";
import { boardsIn } from "./promises.js";
import { readSettings } from "./settings.js";

const isDemo = process.argv.includes("--demo");

/** One person, who gets a key for as long as this runs. */
const forWhoStarted = Effect.fnUntraced(function* (
  options: Omit<Parameters<typeof layerJustMe>[0], "ownerKey">,
) {
  const ownerKey = randomBytes(24).toString("base64url");
  yield* Console.log("Temporary owner key:", ownerKey);
  return layerJustMe({ ...options, ownerKey: Redacted.make(ownerKey) });
});
const services = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* readSettings(isDemo);
    const { origin, pool, databaseUrl, file, sqliteFile } = settings;
    const options = {
      origin,
      project: "kanban",
      resource: origin + "/mcp",
      scopes: ["read", "write"],
    } as const;
    const people = settings.needsKey ? yield* forWhoStarted(options) : layer(options);
    const url = Option.getOrElse(
      Option.orElse(databaseUrl, () => file),
      () => (isDemo ? "demo.sqlite" : "kanban.sqlite"),
    );
    const boards = boardsIn(url, {
      pool,
      sqliteFile: Option.getOrUndefined(sqliteFile),
    });
    return Layer.merge(people, boards);
  }),
);

const seed = Effect.gen(function* () {
  const me = { id: "me", name: "Me" };
  const boards = yield* Boards;
  const own = yield* boards.in({
    actor: me,
    organization: "home",
    write: true,
    admin: true,
    members: [me],
  });
  if ((yield* own.list).length) return;
  const time = yield* Clock.currentTimeMillis;
  yield* own.commit(demoBoard(time));
});
const main = Effect.gen(function* () {
  const { port, host, origin } = yield* readSettings(isDemo);
  const { kind } = yield* People;
  if (isDemo && kind === "me") yield* seed;
  yield* serve(kanbanApp(origin), { port, host });
  yield* Console.log("Agent Kanban", origin);
});

runProduct(main, services);
