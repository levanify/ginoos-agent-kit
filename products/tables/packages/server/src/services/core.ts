import type { Bucket } from "@miso-agent-stack/database";
import { Layer } from "effect";
import type { FileLimits } from "../rules/files.ts";
import { basesLayer } from "./bases.ts";
import { catalogLayer } from "./catalog.ts";
import { changesLayer } from "./changes.ts";
import { crowdLayer } from "./crowd.ts";
import { filesLayer } from "./files.ts";
import { openBasesLayer } from "./open-bases.ts";
import { trailLayer } from "./trail.ts";
import { turnsLayer } from "./turns.ts";

/** Bases with their files and people, on a database and on whoever knows the people. What else there is builds on it. */
export const coreLayer = (settings: {
  readonly bucket?: Bucket | undefined;
  readonly limits?: FileLimits | undefined;
}) =>
  catalogLayer.pipe(
    Layer.provideMerge(changesLayer),
    Layer.provideMerge(basesLayer),
    Layer.provideMerge(filesLayer(settings)),
    Layer.provideMerge(Layer.mergeAll(crowdLayer, trailLayer, openBasesLayer, turnsLayer)),
  );
