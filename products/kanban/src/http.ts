/** The doors as one function, for a host that has its own server or its own people. */
import type { People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { handlerOf } from "@agent-kit/product/effect";
import { Effect } from "effect";
import { cutOff, kanbanApp } from "./edge.js";
import { type Kanban, runOn } from "./promises.js";

export function application(db: Kanban, people: People, origin: string) {
  const app = kanbanApp(origin);
  const handle = handlerOf(app);
  const services = layerFrom(people, ["read", "write"]);
  const all = [...(app.open ?? []), ...app.routes];
  const paths = all.map(({ path }) => path);
  return {
    fetch: (request: Request) =>
      runOn(db, Effect.provide(handle(request), services)).catch(() =>
        runOn(db, cutOff(request, paths)),
      ),
    /** Every address that it answers. */
    routes: all.flatMap(({ methods, path }) =>
      methods.map((method) => ({ method, path })),
    ),
  };
}
