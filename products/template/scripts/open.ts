/** This product in memory and without a port, for tests, benchmarks and the pilot. Whoever opens it closes it. */
import type { People } from "@agent-access/client/effect";
import { testLayer } from "@miso-agent-stack/database/effect/testing";
import { webHandler } from "@miso-agent-stack/product/effect";
import { type Layer, ManagedRuntime } from "effect";
import { liveWith } from "../src/live.ts";
import { product } from "../src/product.ts";
import { STEPS } from "../src/schema.ts";
import { appAt } from "../src/server.ts";

export async function openProduct(origin: string, people: Layer.Layer<People>) {
  const database = testLayer({ name: product.handle, migrations: STEPS });
  const runtime = ManagedRuntime.make(liveWith(origin, database, people));
  const app = appAt(origin);
  const handle = await runtime.runPromise(webHandler(app));
  const request = (path: string, init?: RequestInit) =>
    handle(new Request(new URL(path, origin), init));
  return { app, runtime, handle, request, close: () => runtime.dispose() };
}
