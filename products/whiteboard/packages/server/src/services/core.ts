import type { Files } from "@miso-agent-stack/database/effect";
import { Layer } from "effect";
import { boardsLayer } from "./boards.ts";
import { changeLogLayer } from "./change-log.ts";
import { changesLayer } from "./changes.ts";
import { crowdLayer } from "./crowd.ts";
import { openBoardsLayer } from "./open-boards.ts";
import { snapshotsLayer } from "./snapshots.ts";
import { turnsLayer } from "./turns.ts";
import { uploadShelfLayer } from "./uploads.ts";

/** Boards and their changes, on a database and on whoever knows the people. Everything else builds on this. */
export const coreLayer = <E, R>(files: Layer.Layer<Files, E, R>, uploads = uploadShelfLayer) =>
  changesLayer.pipe(
    Layer.provideMerge(boardsLayer),
    Layer.provideMerge(openBoardsLayer),
    Layer.provideMerge(
      Layer.mergeAll(snapshotsLayer, changeLogLayer, turnsLayer, crowdLayer, uploads),
    ),
    Layer.provideMerge(files),
  );
