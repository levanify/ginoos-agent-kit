/** What one request of a connection may do with its products. Nothing here outlives the request but `Memory`. */
import { Access, type AccessFailure, type KitProduct } from "@agent-access/client/effect";
import { type Contract, contractOf } from "@miso-agent-stack/product";
import { Clock, Context, Effect, Layer, Option, Redacted, Result, type Schema } from "effect";
import { endpoint } from "./address.ts";
import { Memory } from "./memory.ts";
import {
  type Contents,
  MOST_BYTES,
  Read,
  type Resource,
  ResourcePage,
  reasonOf,
  type Tool,
  ToolPage,
  ToolResult,
  type Unanswered,
  unanswered,
  type VisitShape,
} from "./model.ts";
import { ask } from "./rpc.ts";
import { about, publicView, withPrefix } from "./tools.ts";

/** For looking around, where one slow product must not hold up the others. */
const LOOK_MS = 5_000;
const CALL_MS = 24_000;
const MOST_CATALOG = 4 * 1024 * 1024;

type Asked<A> = Effect.Effect<A, Unanswered>;
export interface Offer {
  readonly tool: Tool;
  readonly contract: Contract;
}
/** A product that this connection may use, for one call. */
export interface Opened {
  readonly product: KitProduct;
  readonly find: (name: string) => Asked<(Contract & { readonly allowed: boolean }) | undefined>;
  /** What this connection may do, with what the product says about it. */
  readonly offers: Asked<readonly Offer[]>;
  /** The same tools, or those that it had a moment ago when it does not answer. */
  readonly tools: Asked<readonly Tool[]>;
  readonly resources: Asked<readonly Resource[]>;
  /** `asked` is the address through Kit, and `uri` the one in the product. */
  readonly read: (asked: string, uri: string) => Asked<readonly Contents[] | undefined>;
  readonly call: (tool: string, args: object) => Asked<ToolResult>;
}
export interface Collected<A> {
  readonly items: readonly A[];
  /** Products that did not answer. */
  readonly absent: readonly string[];
  /** Products whose tools are from memory. */
  readonly stale: readonly string[];
}
export interface Session {
  /** Nothing if this connection may not use it, or if there is no such product. */
  readonly connect: (handle: string) => Asked<Opened | undefined>;
  /** Asks all products at once, and goes on without those that do not answer. */
  readonly collect: <A>(get: (product: Opened) => Asked<readonly A[]>) => Asked<Collected<A>>;
}
export class Sessions extends Context.Service<
  Sessions,
  { readonly of: (visit: VisitShape) => Session }
>()("@miso-agent-stack/server/session/Sessions") {}
export const sessionsLayer = Layer.effect(
  Sessions,
  Effect.gen(function* () {
    const access = yield* Access;
    const memory = yield* Memory;
    return { of: (visit) => sessionOf(access, memory, visit) };
  }),
);

const ofAccess = (error: AccessFailure) =>
  unanswered("unconfirmed", reasonOf(error), error.message);

function sessionOf(
  access: Access["Service"],
  memory: Memory["Service"],
  visit: VisitShape,
): Session {
  const { who, organization, trace, note } = visit;
  const token = Redacted.value(visit.token);
  /** Whose tools are remembered. */
  const connection = `${organization} ${who.agent.id}`;
  const failed = (product: KitProduct, { outcome, reason }: Unanswered) =>
    note({ event: "look", ...about(product), outcome, reason });
  const soon = (ms: number) =>
    Effect.map(Clock.currentTimeMillis, (now) => Math.min(visit.until, now + ms));

  function open(product: KitProduct, last: number, stale: Set<string>): Opened {
    const { handle, scopes, resource, pass } = product;
    const request = Effect.fnUntraced(function* <A>(
      method: string,
      params: object,
      answer: Schema.ConstraintDecoder<A>,
      until = last,
    ): Effect.fn.Return<A, Unanswered> {
      // An address that Kit does not take is the trouble of this product alone.
      const url = yield* Effect.mapError(Effect.fromResult(endpoint(resource)), (why) =>
        unanswered("unconfirmed", "wrong address", why),
      );
      return yield* ask({ url, token: pass.token, trace }, { method, params, answer, until });
    });

    const live = Effect.gen(function* () {
      const end = yield* soon(LOOK_MS);
      const until = Math.min(last, end);
      const tools = yield* pages((params) =>
        Effect.map(request("tools/list", params, ToolPage, until), (page) => ({
          items: page.tools,
          next: page.nextCursor,
        })),
      );
      const offered = tools.filter((tool) => contractOf(tool));
      if (tools.length && !offered.length) return yield* unanswered("denied", "no contract");
      yield* requireOnce(tools.map(({ name }) => name));
      return offered;
    });
    const learn = Effect.fnUntraced(function* (
      mayRemember: boolean,
    ): Effect.fn.Return<readonly Tool[], Unanswered> {
      const refresh = yield* memory.refresh(connection, handle, scopes);
      const found = yield* Effect.onInterrupt(Effect.result(live), () => refresh.finish());
      if (Result.isSuccess(found)) {
        yield* refresh.finish(found.success);
        return found.success;
      }
      const error = found.failure;
      if (error.outcome === "denied") {
        yield* refresh.finish([]);
        return yield* error;
      }
      const kept = mayRemember ? yield* refresh.fallback : Option.none();
      yield* refresh.finish();
      if (Option.isNone(kept)) return yield* error;
      stale.add(handle);
      yield* failed(product, error);
      return kept.value;
    });
    const isAllowed = ({ scope }: Contract) => scopes.includes(scope);
    const allowed = (mayRemember: boolean) =>
      Effect.map(learn(mayRemember), (tools) =>
        tools.flatMap((tool): Offer[] => {
          const contract = contractOf(tool);
          return contract && isAllowed(contract) ? [{ tool, contract }] : [];
        }),
      );

    return {
      product,
      find: (name) =>
        Effect.map(learn(false), (tools) => {
          const tool = tools.find((each) => each.name === name);
          const contract = tool && contractOf(tool);
          return contract && { ...contract, allowed: isAllowed(contract) };
        }),
      offers: allowed(false),
      tools: Effect.map(allowed(true), (offers) => offers.map(({ tool }) => tool)),
      resources: Effect.gen(function* () {
        const resources = yield* pages((params) =>
          Effect.map(request("resources/list", params, ResourcePage), (page) => ({
            items: page.resources,
            next: page.nextCursor,
          })),
        );
        yield* requireOnce(resources.map(({ uri }) => uri));
        return resources
          .filter(({ uri }) => uri.startsWith("ui://"))
          .map((each) => publicView(handle, each));
      }),
      read: (asked, uri) =>
        Effect.map(request("resources/read", { uri }, Read), ({ contents }) =>
          contents.some((content) => content.uri !== uri)
            ? undefined
            : contents.map((content) => withPrefix(handle, { ...content, uri: asked })),
        ),
      call: (tool, args) => request("tools/call", { name: tool, arguments: args }, ToolResult),
    };
  }

  return {
    connect: Effect.fn("Session.connect")(function* (handle) {
      // Counts the time that Access takes too.
      const last = yield* soon(CALL_MS);
      const [product] = yield* Effect.mapError(
        access.call("products", { token, handle }),
        ofAccess,
      );
      if (product) return open(product, last, new Set());
      yield* memory.revoke(connection, handle);
      return undefined;
    }),
    collect: Effect.fn("Session.collect")(function* <A>(
      get: (product: Opened) => Asked<readonly A[]>,
    ): Effect.fn.Return<Collected<A>, Unanswered> {
      const products = yield* Effect.mapError(access.call("products", { token }), ofAccess);
      const last = yield* soon(LOOK_MS);
      const stale = new Set<string>();
      const parts = yield* Effect.forEach(
        products,
        (product) =>
          get(open(product, last, stale)).pipe(
            Effect.catchTag("Unanswered", (error) => Effect.as(failed(product, error), undefined)),
            Effect.map((items) => ({ handle: product.handle, items })),
          ),
        { concurrency: "unbounded" },
      );
      const absent: string[] = [];
      const items: A[] = [];
      let size = 0;
      for (const part of parts) {
        const length = part.items ? Buffer.byteLength(JSON.stringify(part.items)) : 0;
        if (!part.items || size + length > MOST_BYTES - 65_536) {
          absent.push(part.handle);
          continue;
        }
        items.push(...part.items);
        size += length;
      }
      return { items, absent, stale: [...stale] };
    }),
  };
}

const requireOnce = (names: readonly string[]): Asked<void> =>
  new Set(names).size === names.length
    ? Effect.void
    : Effect.fail(unanswered("denied", "duplicate names"));

const pages = Effect.fnUntraced(function* <A>(
  read: (params: {
    readonly cursor?: string;
  }) => Asked<{ readonly items: readonly A[]; readonly next: string | undefined }>,
): Effect.fn.Return<readonly A[], Unanswered> {
  const items: A[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let size = 0;
  do {
    if (seen.size >= 32 || (cursor !== undefined && seen.has(cursor)))
      return yield* unanswered("unconfirmed", "incomplete catalog");
    if (cursor !== undefined) seen.add(cursor);
    const page = yield* read(cursor === undefined ? {} : { cursor });
    size += Buffer.byteLength(JSON.stringify(page.items));
    if (size > MOST_CATALOG || items.length + page.items.length > 2_048)
      return yield* unanswered("unconfirmed", "catalog too large");
    items.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return items;
});
