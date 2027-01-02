/** Everything that whoever runs Video can set, from the environment. */
import { existsSync } from "node:fs";
import { bucketSettings, databaseSettings } from "@miso-agent-stack/database/effect";
import { settings } from "@miso-agent-stack/product/effect";
import { Config, Effect, Option } from "effect";

/** Up to 0.3.0 it was the file video.sqlite. What was moved from there is in the folder beside it. */
const usual = () =>
  ["data/video.sqlite.postgres", "data/video.sqlite"].find((path) => existsSync(path)) ??
  "data/video";

const read = settings({
  port: Config.Port("PORT").pipe(Config.withDefault(4800)),
  host: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  origin: Config.option(Config.String("ORIGIN")),
  place: Config.option(Config.String("DATABASE")),
});
export const readSettings = Effect.gen(function* () {
  const { port, host, origin, place } = yield* read();
  const { url, pool, file } = yield* databaseSettings(Option.getOrUndefined(place) || usual());
  const address = Option.getOrElse(origin, () => `http://localhost:${port}`);
  return {
    port,
    host,
    address,
    database: url,
    pool,
    sqliteFile: file,
    bucket: yield* bucketSettings,
  };
});

const CHROMIUM = "/usr/bin/chromium";
/** HyperFrames looks for its browser in the environment. Most servers have one here, and nobody has to say so. */
export const findChromium = Effect.sync(() => {
  if (!process.env.PRODUCER_HEADLESS_SHELL_PATH && existsSync(CHROMIUM))
    process.env.PRODUCER_HEADLESS_SHELL_PATH = CHROMIUM;
});
