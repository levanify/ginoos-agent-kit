/** All services of Kit together. */
import { layerAccess } from "@agent-access/client/effect";
import { Console, DateTime, Effect, Layer } from "effect";
import { memoryLayer } from "./memory.ts";
import { Journal } from "./model.ts";
import { linksLayer } from "./references.ts";
import { sessionsLayer } from "./session.ts";
import type { Settings } from "./settings.ts";

/** One line of JSON on standard output for each entry. */
export const standardOutput = Layer.succeed(Journal, {
  write: (entry) =>
    Effect.flatMap(DateTime.now, (now) =>
      Console.log(JSON.stringify({ at: DateTime.formatIso(now), ...entry })),
    ),
});

export const live = ({ origin, resource, keys, access }: Settings) =>
  Layer.mergeAll(linksLayer(keys, resource), sessionsLayer).pipe(
    Layer.provide(memoryLayer),
    Layer.provideMerge(
      layerAccess({ ...access, origin, resource, scopes: ["read", "write", "publish"] }),
    ),
  );
