/** `pnpm start`: the server with settings from the environment, until it is asked to stop. */
import { join } from "node:path";
import { layerJustMe, layer as peopleLayer } from "@agent-access/client/effect";
import { makeDockerSandbox } from "@levanify/harness-adapters/effect";
import { isOnThisComputer } from "@miso-agent-stack/product/effect";
import { runProduct, secretIn, serve } from "@miso-agent-stack/product/effect/node";
import { Console, Effect, Layer, Redacted } from "effect";
import { harnessApp } from "./app.ts";
import { databaseLayer } from "./database.ts";
import { live, mayListen, ownDatabase } from "./live.ts";
import { Engine } from "./parts.ts";
import { projectOf } from "./people.ts";
import { readSettings } from "./settings.ts";

const main = Effect.gen(function* () {
  const settings = yield* readSettings;
  const { host, port, origin, database, dataDir } = settings;
  yield* mayListen(settings, host);
  // On your own computer it starts without saying who comes in. The key is beside the conversations.
  const key =
    !settings.people && isOnThisComputer(host)
      ? yield* Effect.sync(() => secretIn(join(dataDir, "owner-key")))
      : undefined;
  const project = projectOf(origin);
  const sandbox =
    settings.sandbox === "docker"
      ? makeDockerSandbox({
          ...(settings.image && { image: settings.image }),
          ...(settings.runtime && { runtime: settings.runtime }),
        })
      : undefined;
  const setup = { ...settings, origin: project.origin, sandbox };
  const people = key
    ? layerJustMe({ ...project, ownerKey: Redacted.make(key) })
    : peopleLayer(project);
  // The server is closed before what it works with.
  const services = yield* Layer.build(
    live(setup).pipe(
      Layer.provideMerge(database ? databaseLayer(database) : ownDatabase(dataDir)),
      Layer.provideMerge(people),
    ),
  );
  const listening = yield* serve(harnessApp(setup), { port, host }).pipe(
    Effect.provideContext(services),
  );
  const { models } = yield* Effect.provideContext(Engine, services);
  const harnesses = [...new Set(models.map(({ harness }) => harness))].join(", ");
  yield* Console.log(`Agent Harness on http://${host}:${listening.port} with ${harnesses}`);
  if (key) yield* Console.log(`Sign in at ${origin} with this owner key: ${key}`);
});
// Hosts kill it after ten seconds. A turn gets three of them to end, and its program some more.
runProduct(main, Layer.empty, { longestStop: "9 seconds" });
