/** The last tools of each connection, for when a product does not answer. A call always asks for live rights. */
import { Clock, Context, Effect, Layer, Option, Schema } from "effect";
import { Tool } from "./model.ts";

const KEPT_MS = 300_000;
const MOST_LISTS = 500;
const MOST_EACH = 4 * 1024 * 1024;
const MOST_TOGETHER = 32 * 1024 * 1024;

const Kept = Schema.fromJsonString(
  Schema.Struct({ scope: Schema.String, tools: Schema.Array(Tool) }),
);
const keptIn = Schema.decodeUnknownOption(Kept);

/** One question for the tools of a product. Only the last one that began may change what is kept. */
export interface Refresh {
  /** Without tools it only ends. */
  readonly finish: (tools?: readonly Tool[]) => Effect.Effect<void>;
  readonly fallback: Effect.Effect<Option.Option<readonly Tool[]>>;
}
export class Memory extends Context.Service<
  Memory,
  {
    readonly refresh: (
      connection: string,
      handle: string,
      scopes: readonly string[],
    ) => Effect.Effect<Refresh>;
    readonly revoke: (connection: string, handle: string) => Effect.Effect<void>;
  }
>()("kit/Memory") {
  static readonly layer = Layer.sync(Memory, () => {
    // As text, which takes far less room than what it says.
    const lists = new Map<string, { data: string; expires: number; size: number }>();
    const pending = new Map<string, symbol>();
    let bytes = 0;
    const keyOf = (connection: string, handle: string) => JSON.stringify([connection, handle]);
    const remove = (key: string) => {
      bytes -= lists.get(key)?.size ?? 0;
      lists.delete(key);
    };
    const keep = (key: string, data: string, now: number) => {
      remove(key);
      const size = Buffer.byteLength(data);
      if (size > MOST_EACH) return;
      lists.set(key, { data, size, expires: now + KEPT_MS });
      bytes += size;
      for (const oldest of lists.keys()) {
        if (lists.size <= MOST_LISTS && bytes <= MOST_TOGETHER) break;
        remove(oldest);
      }
    };
    return {
      refresh: (connection, handle, scopes) =>
        Effect.sync(() => {
          const key = keyOf(connection, handle);
          const token = Symbol();
          const scope = scopes.toSorted().join(",");
          pending.set(key, token);
          return {
            finish: (tools) =>
              Effect.map(Clock.currentTimeMillis, (now) => {
                if (pending.get(key) !== token) return;
                pending.delete(key);
                if (tools) keep(key, JSON.stringify({ scope, tools }), now);
              }),
            fallback: Effect.map(Clock.currentTimeMillis, (now) => {
              const entry = lists.get(key);
              if (!entry || entry.expires <= now) return Option.none();
              return keptIn(entry.data).pipe(
                Option.filter((saved) => saved.scope === scope),
                Option.map(({ tools }) => tools),
              );
            }),
          };
        }),
      revoke: (connection, handle) =>
        Effect.sync(() => {
          const key = keyOf(connection, handle);
          pending.delete(key);
          remove(key);
        }),
    };
  });
}
