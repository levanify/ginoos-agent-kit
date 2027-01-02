/** Everything that is the same on every cloud, over what a cloud supplies (`ports.ts`). */
import { Effect, Layer } from "effect";
import { Sources } from "./contracts.ts";
import { dataLayer } from "./data/index.ts";
import type { SiteError } from "./errors.ts";
import { logs } from "./log.ts";
import { peopleLayer } from "./people.ts";
import { sessionsLayer } from "./sessions.ts";
import { siteAccessLayer } from "./sites/access.ts";
import { sitesLayer } from "./sites/index.ts";
import { transferLayer } from "./sites/transfer.ts";
import { Trash, trashLayer } from "./sites/trash.ts";
import { versionsLayer } from "./sites/versions.ts";
import { sourcesLayer } from "./sources/index.ts";

export { handle } from "./http/index.ts";

/** All services, for `handle` and `tick`. */
export const platformLayer = Layer.mergeAll(sourcesLayer, transferLayer, sessionsLayer).pipe(
  Layer.provideMerge(Layer.merge(sitesLayer, dataLayer)),
  Layer.provideMerge(trashLayer),
  Layer.provideMerge(versionsLayer),
  Layer.provideMerge(siteAccessLayer),
  Layer.provideMerge(peopleLayer),
  Layer.provideMerge(logs),
);

/** What a server does by itself, every minute. Each on its own, so that none waits for another that takes long. */
export const chores: readonly {
  readonly name: string;
  readonly work: Effect.Effect<unknown, SiteError, Sources | Trash>;
}[] = [
  {
    name: "Refreshing the sources that are due",
    work: Effect.flatMap(Sources, (to) => to.runDue()),
  },
  { name: "Emptying the trash", work: Effect.flatMap(Trash, (the) => the.purgeTrash) },
];

/** All of it once, for a cloud that calls us every minute. */
export const tick = Effect.forEach(chores, ({ work }) => work, {
  concurrency: "unbounded",
  discard: true,
}).pipe(Effect.withSpan("tick"));
