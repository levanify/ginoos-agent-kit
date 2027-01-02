/** Everything that this server is told from outside. `.env.example` explains it. */
import { databaseSettings } from "@miso-agent-stack/database/effect";
import { settings } from "@miso-agent-stack/product/effect";
import { Config } from "effect";
import { product } from "./product.ts";

export const readSettings = settings({
  port: Config.Port("PORT").pipe(Config.withDefault(product.port)),
  host: Config.NonEmptyString("HOST").pipe(Config.withDefault("127.0.0.1")),
  origin: Config.option(Config.URL("ORIGIN")),
  /** A server at DATABASE_URL, or this folder. */
  database: databaseSettings(`data/${product.handle}`),
});
