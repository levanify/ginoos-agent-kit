/** The CRM as a function from a request to its answer, for programs with promises that serve it themselves. */
import type { People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { webHandler } from "@agent-kit/product/effect";
import { Effect, Layer, Logger } from "effect";
import type { Database } from "./database.ts";
import { alone, together } from "./live.ts";
import { appAt } from "./web.ts";

/** What the bridge of the database answers once it is closed. Agent Access or the program can say it too, while the database is open. */
const CLOSED = 503;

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
      Effect.scoped(Effect.provide(webHandler(app), services)),
      (made) => {
        answer = made;
        return made;
      },
    ),
  );
  /** The address as its route is written. What else stands in one can be a secret. */
  const placeOf = ({ method, url }: Request) => {
    const given = new URL(url).pathname.split("/");
    const found = app.routes.find(({ methods, path }) => {
      const parts = path.split("/");
      return (
        methods.some((one) => one === method) &&
        parts.length === given.length &&
        parts.every((part, i) => part.startsWith(":") || part === given[i])
      );
    });
    return `${method} ${found?.path ?? "(no route)"}`;
  };
  /** Its own log is gone with the database, so this is written without it. */
  const tell = (request: Request, why: string) =>
    Effect.runSync(
      Effect.logError(`${placeOf(request)} was not answered: ${why}`).pipe(
        Effect.provideService(Logger.LogToStderr, true),
      ),
    );
  return {
    fetch: (request: Request): Promise<Response> => {
      const isLate = db.isClosed;
      // At once when it can, so that closing the database waits for a request from the moment it is given.
      const given = answer?.(request) ?? handler.then((made) => made(request));
      return given.then((response) => {
        if (response.status === CLOSED && db.isClosed)
          tell(
            request,
            isLate
              ? "the database is closed."
              : "the database closed before it was done. Nobody knows whether it was saved.",
          );
        return response;
      });
    },
    routes: app.routes.flatMap(({ methods, path }) =>
      methods.map((method) => ({ method, path })),
    ),
  };
}
