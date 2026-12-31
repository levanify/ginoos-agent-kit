/** The CRM as a function from a request to its answer, for programs with promises that serve it themselves. */
import type { People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { webHandler } from "@agent-kit/product/effect";
import { Effect, Layer } from "effect";
import type { Database } from "./database.ts";
import { alone, together } from "./live.ts";
import { appAt } from "./web.ts";

/** `people` is Agent Access. Without it, members sign in with the tokens that this CRM gave them. */
export function application(db: Database, origin: string, people?: People) {
  const app = appAt(origin);
  const services = people
    ? together(origin).pipe(Layer.provide(layerFrom(people)))
    : alone;
  // The services hold nothing that has to be closed. The database is whoever's who opened it.
  const handler = db.run(
    Effect.scoped(Effect.provide(webHandler(app), services)),
  );
  return {
    fetch: (request: Request): Promise<Response> =>
      handler.then((answer) => answer(request)),
    routes: app.routes.flatMap(({ methods, path }) =>
      methods.map((method) => ({ method, path })),
    ),
  };
}
