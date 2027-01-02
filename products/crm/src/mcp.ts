/** MCP over stdio, for one member of a CRM that runs without Agent Access. */
import { runProduct, serveStdio } from "@miso-agent-stack/product/effect/node";
import { Context, Effect, Layer, Redacted } from "effect";
import { alone, databaseHere } from "./live.ts";
import { throughToken } from "./people.ts";
import { Caller } from "./session.ts";
import { readToken } from "./settings.ts";
import { direct } from "./tools.ts";

process.umask(0o077);
const start = Effect.gen(function* () {
  const { token } = yield* readToken();
  const enter = throughToken(token ?? Redacted.make(""));
  // A wrong token ends it now, and not at the first question.
  yield* Context.get((yield* enter).services, Caller).session;
  yield* serveStdio(direct, { by: enter });
});
const services = alone.pipe(Layer.provide(databaseHere()));
runProduct(start, services, { ends: true });
