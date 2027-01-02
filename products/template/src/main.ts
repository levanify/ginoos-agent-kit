import { layer as peopleLayer } from "@agent-access/client/effect";
import { Database } from "@miso-agent-stack/database/effect";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { Console, Effect, Layer, Option } from "effect";
import { Site } from "./actor.ts";
import { liveWith } from "./live.ts";
import { product, projectAt } from "./product.ts";
import { STEPS } from "./schema.ts";
import { appAt } from "./server.ts";
import { readSettings } from "./settings.ts";

/** They close after the server has given its last answer, because `runProduct` gets them beside it. */
const services = Layer.unwrap(
  Effect.map(readSettings(), ({ port, origin, database: { url, pool } }) => {
    const project = projectAt(
      Option.getOrElse(origin, () => new URL(`http://localhost:${port}`)).origin,
    );
    const saved = Database.layer({ url, pool, name: product.handle, migrations: STEPS });
    return liveWith(project.origin, saved, peopleLayer(project));
  }),
);
const answers = Effect.gen(function* () {
  const { port, host } = yield* readSettings();
  const { origin } = yield* Site;
  yield* serve(appAt(origin), { port, host });
  yield* Console.log(`${product.title} is at ${origin}`);
});
runProduct(answers, services);
