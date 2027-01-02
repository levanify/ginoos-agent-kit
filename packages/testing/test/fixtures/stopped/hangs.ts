/** Leaves a file in the temporary folder, and is in the middle of something until somebody stops the run. */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

writeFileSync(join(tmpdir(), "left"), "");
await pause(120_000);
