/** Puts the services together. Tests give it other people and an empty database. */
import type { People } from "@agent-access/client/effect";
import type { Database } from "@miso-agent-stack/database/effect";
import { Layer } from "effect";
import { Site } from "./actor.ts";
import { storeLayer } from "./store.ts";

export const liveWith = <E, E2>(
  origin: string,
  database: Layer.Layer<Database, E>,
  people: Layer.Layer<People, E2>,
) =>
  Layer.mergeAll(storeLayer.pipe(Layer.provide(database)), Layer.succeed(Site, { origin }), people);
