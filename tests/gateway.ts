/** Kit for code with promises: tests and the pilot. A server runs `src/main.ts`. */
import { People } from "@agent-access/client/effect";
import { handlerOf } from "@agent-kit/product/effect";
import { Effect, Layer, ManagedRuntime } from "effect";
import { live, standardOutput } from "../src/live.ts";
import { type Entry, Journal } from "../src/model.ts";
import { appOf } from "../src/server.ts";
import { type Env, readSettings } from "../src/settings.ts";

export interface Gateway {
  fetch(request: Request): Promise<Response>;
  /** When Agent Access has what agents did. */
  recorded(): Promise<void>;
}
/** Throws when a setting is wrong. */
export function gateway(env: Env, log?: (entry: Entry) => void): Gateway {
  const settings = Effect.runSync(readSettings(env));
  const journal = log
    ? Layer.succeed(Journal, { write: (entry) => Effect.sync(() => log(entry)) })
    : standardOutput;
  const runtime = ManagedRuntime.make(Layer.merge(live(settings), journal));
  const handle = handlerOf(appOf(settings));
  return {
    fetch: (request) => runtime.runPromise(handle(request), { signal: request.signal }),
    recorded: () => runtime.runPromise(Effect.flatMap(People, ({ recorded }) => recorded)),
  };
}
