/** The doors as one function, for a host that has its own server or its own people. */
import type { People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { handlerOf } from "@agent-kit/product/effect";
import { Effect } from "effect";
import { kanban, kanbanApp } from "./edge.js";
import { type Kanban, runOn } from "./promises.js";

const { broken, json } = kanban.refusals;
/** The boards closed before it was done, and waited as long as they could. Nobody knows whether it was saved. */
const cut = () => Response.json(json(broken), { status: broken.status });

export function application(db: Kanban, people: People, origin: string) {
  const app = kanbanApp(origin);
  const handle = handlerOf(app);
  const services = layerFrom(people, ["read", "write"]);
  return {
    fetch: (request: Request) =>
      runOn(db, Effect.provide(handle(request), services)).catch(cut),
    /** Every address that it answers. */
    routes: [...(app.open ?? []), ...app.routes].flatMap(({ methods, path }) =>
      methods.map((method) => ({ method, path })),
    ),
  };
}
