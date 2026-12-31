/** A whole program that answers over standard input, for the test that starts one. */
import { Context, Effect, Layer } from "effect";
import { product } from "../src/effect/index.ts";
import { runProduct, serveStdio } from "../src/effect/node.ts";

const by = Effect.succeed({ scopes: ["read"], services: Context.empty() });
const empty = product({ name: "empty", version: "1", actions: [] });
// The layer takes a moment, and by then the lines are there.
const slow = Layer.effectDiscard(Effect.sleep("300 millis"));
runProduct(serveStdio(empty, { by }), slow, { ends: true });
