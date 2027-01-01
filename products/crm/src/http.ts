/** The CRM as a function from a request to its answer, for programs with promises that serve it themselves. */
import type { People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { webHandler } from "@agent-kit/product/effect";
import { Effect, Layer, Logger } from "effect";
import type { Database } from "./database.ts";
import { alone, together } from "./live.ts";
import { appAt } from "./web.ts";

/** `people` is Agent Access. Without it, members sign in with the tokens that this CRM gave them. */
export function application(db: Database, origin: string, people?: People) {
  const app = appAt(origin);
  const services = people
    ? together(origin).pipe(Layer.provide(layerFrom(people)))
    : alone;
  let answer: ((request: Request) => Promise<Response>) | undefined;
  // The services hold nothing that has to be closed. The database is whoever's who opened it.
  const handler = db.run(
    Effect.map(
      webHandler(app).pipe(
        Effect.provideService(Logger.LogToStderr, true),
        Effect.provide(services),
        Effect.scoped,
      ),
      (made) => {
        answer = made;
        return made;
      },
    ),
  );
  return {
    // At once when it can, so that closing the database waits for a request from the moment it is given.
    fetch: (request: Request): Promise<Response> =>
      answer?.(request) ?? handler.then((made) => made(request)),
    routes: app.routes.flatMap(({ methods, path }) =>
      methods.map((method) => ({ method, path })),
    ),
  };
}
