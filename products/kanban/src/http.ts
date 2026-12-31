/** The doors as one function, for a host that has its own server or its own people. */
import type { People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { bridge, handlerOf } from "@agent-kit/product/effect";
import { Layer } from "effect";
import { kanbanApp } from "./edge.js";
import { boardsOf, type Kanban } from "./promises.js";

export function application(db: Kanban, people: People, origin: string) {
  const app = kanbanApp(origin);
  const handle = handlerOf(app);
  const { run } = bridge(
    Layer.merge(boardsOf(db), layerFrom(people, ["read", "write"])),
  );
  return {
    fetch: (request: Request) => run(handle(request)),
    /** Every address that it answers. */
    routes: [...(app.open ?? []), ...app.routes].flatMap(({ methods, path }) =>
      methods.map((method) => ({ method, path })),
    ),
  };
}
