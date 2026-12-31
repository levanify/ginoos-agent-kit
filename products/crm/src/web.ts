/** Every address: the page, the API for programs, and MCP for agents. */
import { readFile } from "node:fs/promises";
import {
  type Ask,
  actionRoutes,
  answerMcp,
  httpApp,
  route,
  traceOf,
  within,
} from "@agent-kit/product/effect";
import { Context, Effect, Result, Schema } from "effect";
import type { Sent } from "./actions.ts";
import {
  Broken,
  Forbidden,
  Invalid,
  NotFound,
  NotJson,
  SignedOut,
  TooLarge,
  Unsupported,
} from "./errors.ts";
import { kinds } from "./model.ts";
import { spec } from "./openapi.ts";
import { read } from "./reading.ts";
import { Caller, Door } from "./session.ts";
import { api, direct, forKit } from "./tools.ts";
import { version } from "./version.ts";

const V1 = "/v1";
const web = new URL(
  import.meta.url.endsWith(".ts") ? "../dist/web/" : "../web/",
  import.meta.url,
);
const nowhere = Effect.suspend(() =>
  Effect.fail(new NotFound({ message: "Not found" })),
);
/** A file of the page. One that is missing is a mistake of ours: `pnpm build` makes them all. */
const pageFile = (name: string) =>
  Effect.tryPromise({
    try: () => readFile(new URL(name, web), "utf8"),
    catch: () => new Broken({ message: `${name} is missing. Build the page.` }),
  }).pipe(Effect.catchTag("Broken", (error) => Effect.die(error)));
const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const TYPES = { css: "text/css", js: "text/javascript" };
const page = [
  route("GET", "/", () =>
    Effect.map(
      pageFile("index.html"),
      (html) =>
        new Response(html, {
          headers: {
            "content-type": "text/html; charset=UTF-8",
            "content-security-policy": CSP,
          },
        }),
    ),
  ),
  route(
    "GET",
    "/assets/:file",
    Effect.fnUntraced(function* ({ params: { file = "" } }) {
      const ending = /^[\w-]+\.(css|js)$/.exec(file)?.[1];
      if (ending !== "css" && ending !== "js") return yield* nowhere;
      const text = yield* pageFile(`assets/${file}`);
      return new Response(text, {
        headers: { "content-type": TYPES[ending] },
      });
    }),
  ),
];
const enter = Effect.fnUntraced(function* ({ request }: Ask) {
  return yield* (yield* Door).enter(request);
});
/** For the API: whoever writes can say for whom, so that nothing is saved for somebody who signed in since. */
const enterAs = Effect.fnUntraced(function* (ask: Ask) {
  const entered = yield* enter(ask);
  const asked = ask.header("x-member");
  if (asked === undefined) return entered;
  const { member } = Context.get(entered.services, Caller);
  if (asked !== (yield* member).id)
    return yield* new SignedOut({
      message:
        "Somebody else is signed in now, and nothing was saved. Sign in again.",
    });
  return entered;
});

/** What stands for the body of a request until the record is saved. */
const bodyOf = Effect.fnUntraced(function* (ask: Ask) {
  if (!ask.header("content-type")?.startsWith("application/json"))
    return Result.fail(new NotJson({ message: "Expected application/json" }));
  const malformed = new Invalid({ message: "Malformed JSON" });
  // One that is too large is no JSON either, but its sender has to know why.
  return Result.mapError(yield* Effect.result(ask.text), (why) =>
    why instanceof TooLarge ? why : malformed,
  ).pipe(
    Result.flatMap((text) =>
      Schema.decodeUnknownResult(Json)(text).pipe(
        Result.mapError(() => malformed),
      ),
    ),
  );
});
const Json = Schema.fromJsonString(Schema.Unknown);
const Kinds = Schema.Literals(kinds);
const knownKind = ({ params: { kind } }: Ask) =>
  kind === undefined
    ? Effect.void
    : Effect.asVoid(Effect.fromResult(read(Kinds, kind)));

/** Kinds that no action knows get as far as the check of the kind. */
const unknownKinds = (["POST", "PATCH"] as const).map((method) =>
  route(method, method === "POST" ? "/:kind" : "/:kind/:id", (ask) =>
    Effect.andThen(knownKind(ask), nowhere),
  ),
);
const v1 = [
  route(
    "GET",
    `${V1}/me`,
    Effect.fnUntraced(function* (ask) {
      return Response.json((yield* enterAs(ask)).me);
    }),
  ),
  ...actionRoutes(api, {
    path: V1,
    by: enterAs,
    given: Effect.fnUntraced(function* (ask, { name, scope }) {
      yield* knownKind(ask);
      if (name === "search") return { filter: ask.query };
      if (scope === "read") return {};
      const data: Sent = yield* bodyOf(ask);
      return { key: ask.header("idempotency-key"), data };
    }),
  }),
  ...within(
    V1,
    (ask) => Effect.map(enterAs(ask), ({ services }) => services),
    unknownKinds,
  ),
];
const missing = Effect.fnUntraced(function* (ask: Ask) {
  const { method } = ask.request;
  const { pathname } = ask.url;
  if (pathname !== V1 && !pathname.startsWith(`${V1}/`)) return yield* nowhere;
  yield* enterAs(ask);
  if (!["PUT", "PATCH", "POST", "DELETE"].includes(method))
    return yield* nowhere;
  return yield* new Unsupported({ message: "Unsupported operation" });
});

const mcp = route(
  ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  "/mcp",
  Effect.fnUntraced(function* (ask) {
    const { request } = ask;
    const entered = yield* enter(ask);
    if (request.method !== "POST")
      return Response.json(
        { error: "Use POST", code: "unsupported" },
        { status: 405, headers: { allow: "POST" } },
      );
    const product = entered.kit ? forKit : direct;
    const asked = { product, entered, trace: traceOf(request) };
    return yield* answerMcp(asked, request, ask.text);
  }),
);

/** `origin` is the address at which people and agents reach this server. */
export const appAt = (origin: string) =>
  httpApp({
    before: Effect.fnUntraced(function* ({ request, header }) {
      const from = header("origin");
      if (from !== undefined && from !== origin)
        return yield* new Forbidden({
          message: "Cross-origin request refused",
        });
      return yield* (yield* Door).page(request);
    }),
    routes: [
      route("GET", "/health", () =>
        Effect.succeed(Response.json({ ok: true, version })),
      ),
      route("GET", "/openapi.json", () => Effect.succeed(Response.json(spec))),
      ...page,
      mcp,
      ...v1,
    ],
    missing,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
    maxBytes: 1_500_000,
    refusals: api.refusals,
  });
