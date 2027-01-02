/** The HTTP edge: from a web `Request` to a web `Response`, so that Node, Bun and Cloudflare Workers can use it. */
import { Context, Deferred, type Duration, Effect, Exit, Stream } from "effect";
import * as FindMyWay from "effect/http/FindMyWay";
import type { Action } from "./action.ts";
import { type Refusal, Respond } from "./errors.ts";
import { isRecord } from "./fields.ts";
import { untilRead } from "./length.ts";
import { answerMcp } from "./mcp.ts";
import { describe } from "./openapi.ts";
import {
  type Entered,
  isRespond,
  outside,
  type Product,
  perform,
  type Refusals,
  usualRefusals,
} from "./product.ts";
import { IfCut, STOPPED, Underway } from "./underway.ts";

/** One request, and what was read from it. */
export interface Ask {
  /** For what works with a web `Request`, such as Agent Access. Its body is never larger than allowed. */
  readonly request: Request;
  readonly url: URL;
  /** The named parts of the path. `*` is the rest of it. */
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  readonly header: (name: string) => string | undefined;
  readonly cookie: (name: string) => string | undefined;
  /** The address at the other end of the connection. Behind a proxy it is the proxy. */
  readonly peer: string | undefined;
  readonly text: Effect.Effect<string, Refusal>;
  readonly bytes: Effect.Effect<Uint8Array<ArrayBuffer>, Refusal>;
  /** The body as an object. Nothing sent is an empty one. */
  readonly json: Effect.Effect<Readonly<Record<string, unknown>>, Refusal>;
  readonly form: Effect.Effect<FormData, Refusal>;
}
export type No = Refusal | Respond;
export type Handler<R> = (ask: Ask) => Effect.Effect<Response, No, R>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
export interface Route<out R = never> {
  readonly methods: readonly Method[];
  /** `/files/:file`, `/mcp/:brain?` or `/assets/*`. */
  readonly path: `/${string}`;
  readonly handler: Handler<R>;
  readonly options: RouteOptions;
}
type NeedOf<One> = One extends Route<infer R> ? R : never;
export interface RouteOptions {
  /** Instead of the limit of the app. `Infinity` for an upload that is read as a stream. */
  readonly maxBytes?: number;
}
export const route = <R = never>(
  method: Method | readonly Method[],
  path: `/${string}`,
  handler: Handler<R>,
  options: RouteOptions = {},
): Route<R> => ({
  methods: typeof method === "string" ? [method] : method,
  ...{ path, handler, options },
});

/** Ends the request with this answer: `return yield* respond(Response.redirect(url))`. */
export const respond = (response: Response): Effect.Effect<never, Respond> =>
  Effect.fail(new Respond({ response }));

/** Puts routes below a path, and gives them what `by` finds out about the request, such as who asks. */
export const within = <S, RBy, const Routes extends readonly Route<unknown>[]>(
  path: `/${string}` | "",
  by: (ask: Ask) => Effect.Effect<Context.Context<S>, No, RBy>,
  routes: Routes,
): Route<RBy | Exclude<NeedOf<Routes[number]>, S>>[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a route needs what `NeedOf` reads from its type
  (routes as readonly Route<unknown>[] as readonly Route<NeedOf<Routes[number]>>[]).map((each) => ({
    ...each,
    path: path === "" ? each.path : each.path === "/" ? path : `${path}${each.path}`,
    handler: (ask) =>
      Effect.flatMap(by(ask), (services) => Effect.provideContext(each.handler(ask), services)),
  }));

const TRACE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** Miso Agent Stack gives each call a trace, so that what both say about it can be joined. */
export const traceOf = ({ headers }: Request) => {
  const trace = headers.get("x-kit-trace");
  return trace && TRACE.test(trace) ? trace.toLowerCase() : null;
};
export interface Door<S, RBy> {
  /** Who comes in, or why not. From Agent Access. */
  readonly by: (ask: Ask) => Effect.Effect<Entered<S>, No, RBy>;
}

/** The MCP address. Any instance can answer any message of it. */
export const mcpRoute = <R, S, RBy>(
  product: Product<R>,
  { path = "/mcp", by, maxBytes }: Door<S, RBy> & { path?: `/${string}` } & RouteOptions,
): Route<RBy | Exclude<R, S>> =>
  route(
    ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    path,
    Effect.fnUntraced(function* (ask) {
      const entered = yield* by(ask);
      const asked = { product, entered, trace: traceOf(ask.request) };
      return yield* answerMcp(asked, ask.request, ask.text);
    }),
    maxBytes === undefined ? {} : { maxBytes },
  );

/** A route for each action that has a path. */
export const actionRoutes = <R, S, RBy>(
  product: Product<R>,
  {
    path: prefix,
    by,
    given = (ask, { method }) => (method === "GET" ? Effect.succeed(ask.query) : ask.json),
  }: Door<S, RBy> & {
    readonly path: `/${string}` | "";
    /** What was asked, without the fields of the path, which come from there. Left out: the query of a GET, else the body. */
    readonly given?: (ask: Ask, action: Action<unknown>) => Effect.Effect<object, No>;
  },
): Route<RBy | Exclude<R, S>>[] =>
  product.actions.flatMap((action) => {
    const { path, method } = action;
    if (path === undefined) return [];
    const named = path.split("/").flatMap((part) => (part.startsWith(":") ? [part.slice(1)] : []));
    return route(
      method,
      `${prefix}${path}` as `/${string}`,
      Effect.fnUntraced(function* (ask) {
        const entered = yield* by(ask);
        const asked = yield* given(ask, action);
        const inPath = Object.fromEntries(named.map((name) => [name, ask.params[name]]));
        const input = { ...asked, ...inPath };
        const trace = traceOf(ask.request);
        const { data, extras } = yield* perform(product, action, entered, input, trace);
        if (!extras.file) return Response.json(data);
        const { type, bytes, headers } = extras.file;
        return new Response(bytes, { headers: { "content-type": type, ...headers } });
      }),
      action.maxBytes === undefined ? {} : { maxBytes: action.maxBytes },
    );
  });
/**
 * Reads numbers, booleans, lists and objects of a query as JSON, where the input of the action is no text:
 * `given: (ask, action) => action.method === "GET" ? Effect.succeed(typedQuery(ask.query, action)) : ask.json`.
 */
export function typedQuery(
  texts: Readonly<Record<string, string>>,
  { inputSchema }: Pick<Action<unknown>, "inputSchema">,
): object {
  const fields = isRecord(inputSchema.properties) ? inputSchema.properties : {};
  const read = (name: string, text: string): unknown => {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!isRecord(field) || [field.type].flat().includes("string")) return text;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };
  return Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, read(name, text)]));
}
/** OpenAPI of the actions, for programs. */
export const openApiRoute = <R>(
  product: Product<R>,
  options: Parameters<typeof describe>[1] & { readonly path: `/${string}` },
): Route => {
  let made: object | undefined;
  return route("GET", options.path, () => {
    made ??= describe(product, options);
    return Effect.succeed(Response.json(made));
  });
};

export interface App<R> {
  /** Answered before `before`, for everybody: whether it is healthy, and files of the page. */
  readonly open?: readonly Route<R>[];
  /** Every other request passes here first. An answer ends it, as a sign-in page of Agent Access does. */
  readonly before?: (ask: Ask) => Effect.Effect<Response | null, No, R>;
  readonly routes: readonly Route<R>[];
  /** For all but `open`: headers that an answer does not have already. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The last word on every answer. */
  readonly after?: (response: Response, ask: Ask) => Response;
  /** Left out: 404 Not Found. */
  readonly missing?: Handler<R>;
  /** Of a body. Left out: 1 MiB. */
  readonly maxBytes?: number;
  /** Pass those of the product. */
  readonly refusals?: Refusals;
}

/** An app of these parts, which needs what any of them needs. */
export const httpApp = <
  const Routes extends readonly Route<unknown>[],
  const Open extends readonly Route<unknown>[] = readonly [],
  RBefore = never,
  RMissing = never,
>(
  about: Omit<App<unknown>, "routes" | "open" | "before" | "missing"> & {
    readonly routes: Routes;
    readonly open?: Open;
    readonly before?: (ask: Ask) => Effect.Effect<Response | null, No, RBefore>;
    readonly missing?: Handler<RMissing>;
  },
): App<NeedOf<Routes[number]> | NeedOf<Open[number]> | RBefore | RMissing> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an app needs what its parts need, which the type of `about` leaves out
  about as never;

type Found<R> = { readonly route: Route<R>; readonly params: Record<string, string> };
function finder<R>(routes: readonly Route<R>[]) {
  // A path is only itself. Another spelling that also got here would pass a check that looks at the path.
  const ways = FindMyWay.make<Route<R>>({ ...FindMyWay.strictConfig, maxParamLength: 4_096 });
  for (const each of routes) ways.on(each.methods, each.path, each);
  return (method: string, url: URL): Found<R> | undefined => {
    const found = ways.find(method === "HEAD" ? "GET" : method, url.pathname);
    if (!found) return undefined;
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(found.params)) {
      if (value === undefined) continue;
      if (value === "" && name !== "*") return undefined;
      params[name] = value;
    }
    return { route: found.handler, params };
  };
}

const cookieOf = (header: string | null, name: string) => {
  for (const pair of header?.split(";") ?? []) {
    const at = pair.indexOf("=");
    if (at < 0 || pair.slice(0, at).trim() !== name) continue;
    const value = pair.slice(at + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
};
function askOf(
  request: Request,
  url: URL,
  params: Readonly<Record<string, string>>,
  peer: string | undefined,
  { notJson, tooLarge }: Refusals,
  isOver: () => boolean = () => false,
): Ask {
  // Who asked went away, or sent half of it. There is nobody to tell.
  const read = <A>(work: () => Promise<A>) =>
    Effect.tryPromise({ try: work, catch: () => (isOver() ? tooLarge : notJson) });
  const text = read(() => request.text());
  return {
    ...{ request, url, params, peer, text },
    get query() {
      // The first one counts.
      return Object.fromEntries([...url.searchParams].reverse());
    },
    header: (name) => request.headers.get(name) ?? undefined,
    cookie: (name) => cookieOf(request.headers.get("cookie"), name),
    bytes: read(async () => new Uint8Array(await request.arrayBuffer())),
    form: read(() => request.formData()),
    json: Effect.flatMap(text, (said) => {
      try {
        const given: unknown = JSON.parse(said || "{}");
        if (isRecord(given)) return Effect.succeed(given);
      } catch {
        // Says the same as for anything else that is no object.
      }
      return Effect.fail(notJson);
    }),
  };
}

/**
 * Holds a body to its limit. One that says how long it is, is refused at once: servers hold it to that. The rest is
 * counted while somebody reads it, so nobody who may not come in makes the server keep it.
 */
function bounded(given: Request, most: number) {
  let isTooLarge = false;
  const isOver = () => isTooLarge;
  if (given.body === null || most === Number.POSITIVE_INFINITY) return { request: given, isOver };
  const length = given.headers.get("content-length");
  if (length !== null) {
    isTooLarge = !(Number(length) <= most);
    return { request: given, isOver };
  }
  let size = 0;
  const counted = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(part, out) {
      size += part.byteLength;
      if (size <= most) return out.enqueue(part);
      isTooLarge = true;
      out.error(new Error("The body is too large."));
    },
  });
  const { method, headers, signal } = given;
  const body = given.body.pipeThrough(counted);
  // Fetch wants to hear that a stream is sent while the answer is not here yet.
  const init = { ...{ method, headers, signal, body }, duplex: "half" };
  return { request: new Request(given.url, init), isOver };
}

const withHeaders = (response: Response, headers: Readonly<Record<string, string>>): Response => {
  const missing = Object.entries(headers).filter(([name]) => !response.headers.has(name));
  if (!missing.length) return response;
  // Those of `Response.redirect` and `fetch` cannot be changed.
  const { status, statusText } = response;
  const made = new Response(response.body, {
    ...{ status, statusText },
    headers: response.headers,
  });
  for (const [name, value] of missing) made.headers.set(name, value);
  return made;
};

const sayNo = (no: Refusal, refusals: Refusals): Response =>
  Response.json(refusals.json(no), {
    status: no.status,
    ...(no.headers && { headers: { ...no.headers } }),
  });
/** The answer to what is not even a request that a route could get. */
export const turnAway = <R>({ refusals = usualRefusals, headers = {} }: App<R>, no: Refusal) =>
  withHeaders(sayNo(no, refusals), headers);

/** Answers one request. It never fails: what goes wrong is logged, and answered as `broken`. */
export function handlerOf<R>(
  app: App<R>,
): (request: Request, peer?: string) => Effect.Effect<Response, never, R> {
  const { before, headers, after, maxBytes = 1024 * 1024, refusals = usualRefusals } = app;
  const open = finder(app.open ?? []);
  const others = finder(app.routes);
  const missing: Handler<R> =
    app.missing ?? (() => Effect.succeed(new Response("404 Not Found", { status: 404 })));
  const answer = Effect.fnUntraced(function* (given: Request, peer?: string) {
    const url = new URL(given.url);
    const free = open(given.method, url);
    const found = free ?? others(given.method, url);
    let ask = askOf(given, url, found?.params ?? {}, peer, refusals);
    const work = Effect.gen(function* () {
      const { request, isOver } = bounded(given, found?.route.options.maxBytes ?? maxBytes);
      if (isOver()) return yield* Effect.fail(refusals.tooLarge);
      ask = askOf(request, url, found?.params ?? {}, peer, refusals, isOver);
      const done = !free && before && (yield* before(ask));
      if (done) return done;
      return yield* (found?.route.handler ?? missing)(ask);
    });
    const exit = yield* Effect.exit(work);
    let response: Response;
    if (Exit.isSuccess(exit)) response = exit.value;
    else {
      const where = `${given.method} ${found?.route.path ?? ""}`;
      const no = yield* outside(exit.cause, refusals, where, traceOf(given));
      response = isRespond(no) ? no.response : sayNo(no, refusals);
    }
    if (given.method === "HEAD" && response.body) {
      // Nobody reads it, so what makes it would go on for ever.
      const unread = response.body;
      yield* Effect.promise(() => unread.cancel().catch(() => undefined));
      const { status, statusText, headers } = response;
      response = new Response(null, { status, statusText, headers });
    }
    if (!free && headers) response = withHeaders(response, headers);
    return after ? after(response, ask) : response;
  });
  return (given, peer) => {
    const trace = traceOf(given);
    // With it in the log, one number leads to all that belongs to a call. `Jobs.offer` keeps it with the job.
    return trace ? Effect.annotateLogs(answer(given, peer), { trace }) : answer(given, peer);
  };
}
/** For what was never let in, so nothing of it was done. */
const CLOSED = {
  ...{ _tag: "Closed", status: 503, code: "closed" },
  message: "This server is stopping. Try again soon.",
};
/** For Cloudflare Workers, Bun, tests and code with promises. The end of a `bridge` waits for the answers that began. */
export const webHandler = <R>(
  app: App<R>,
): Effect.Effect<(request: Request, peer?: string) => Promise<Response>, never, R> =>
  Effect.map(Effect.zip(Effect.context<R>(), Underway), ([context, atWork]) => {
    const handle = handlerOf(app);
    const run = Effect.runPromiseWith(context);
    if (!atWork) return (request, peer) => run(handle(request, peer));
    atWork.told ??= context;
    const open = finder(app.open ?? []);
    const others = finder(app.routes);
    /** The route as it is written. What else stands in an address can be a secret. */
    const tell = ({ method, url }: Request, what: string) => {
      const at = new URL(url);
      const path = (open(method, at) ?? others(method, at))?.route.path ?? "(no route)";
      Effect.runForkWith(context)(Effect.logWarning(`${method} ${path} ${what}`));
    };
    let isTold = false;
    return async (request, peer) => {
      const { promise, resolve, reject } = Promise.withResolvers<Response>();
      const ifCut: IfCut = {};
      const stopped = () => {
        const known = ifCut.answer?.(STOPPED);
        resolve(known ? withHeaders(known, app.headers ?? {}) : turnAway(app, STOPPED));
      };
      const entry = atWork.enter(stopped);
      if (!entry) {
        if (!isTold) tell(request, "was refused: this is closed. Later ones are not listed.");
        isTold = true;
        return turnAway(app, CLOSED);
      }
      const { cut, leave } = entry;
      // At that moment the log is still open, and before the answer it may be closed.
      const onCut = () => tell(request, "was cut: this closed before it was done.");
      cut.addEventListener("abort", onCut);
      run(Effect.provideService(handle(request, peer), IfCut, ifCut), { signal: cut })
        .then((answer) => untilRead(answer, entry))
        .then(resolve, (error: unknown) => {
          leave();
          if (cut.aborted) stopped();
          else reject(error);
        })
        .finally(() => cut.removeEventListener("abort", onCut));
      return promise;
    };
  });

/** Refuses pages of other places. Browsers say where a request comes from, and programs do not. */
export const sameOrigin = (origin: string, refusal: Refusal) => (ask: Ask) => {
  const from = ask.header("origin");
  return from === undefined || from === origin ? Effect.succeed(null) : Effect.fail(refusal);
};

/** Fulfilled when the server stops, so that answers without an end can end. */
export const Stopping = Context.Reference<Deferred.Deferred<void>>(
  "@miso-agent-stack/product/Stopping",
  {
    defaultValue: () => Deferred.makeUnsafe<void>(),
  },
);
/** The parts of a stream as an answer. The stream stops when who asked goes away. */
export const streamed = <R>(
  parts: Stream.Stream<Uint8Array<ArrayBuffer>, never, R>,
  init: ResponseInit = {},
): Effect.Effect<Response, never, R> =>
  Effect.map(
    Effect.context<R>(),
    (context) => new Response(Stream.toReadableStreamWith(parts, context), init),
  );
export interface ServerEvent {
  readonly event?: string;
  readonly id?: string;
  readonly data: string;
}
const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ");
const eventText = ({ event, id, data }: ServerEvent) =>
  [
    ...(event === undefined ? [] : [`event: ${oneLine(event)}`]),
    ...data.split(/\r\n|\r|\n/).map((line) => `data: ${line}`),
    ...(id === undefined ? [] : [`id: ${oneLine(id)}`]),
  ].join("\n");
/** A comment. Who listens does not hear it. */
const NOTHING = ":\n\n";
/** Server-sent events. They end when who listens goes away, or the server stops. */
export const events = <R>(
  source: Stream.Stream<ServerEvent, never, R>,
  { beat, headers }: { readonly beat?: Duration.Input; readonly headers?: HeadersInit } = {},
): Effect.Effect<Response, never, R> =>
  Effect.gen(function* () {
    const stopping = yield* Stopping;
    const encoder = new TextEncoder();
    const texts = Stream.map(source, (event) => `${eventText(event)}\n\n`);
    // Proxies close a connection that says nothing for long.
    const beats =
      beat &&
      Stream.drop(
        Stream.map(Stream.tick(beat), () => NOTHING),
        1,
      );
    const all = beats ? Stream.merge(texts, beats, { haltStrategy: "left" }) : texts;
    // Node keeps the headers back until there is something to send. Not with `concat`: the source would begin later, and
    // miss what comes until then.
    const parts = Stream.merge(Stream.make(NOTHING), all).pipe(
      Stream.map((text) => encoder.encode(text)),
      Stream.interruptWhen(Deferred.await(stopping)),
    );
    const usual = { "content-type": "text/event-stream", "cache-control": "no-cache" };
    const answer = yield* streamed(parts, headers ? { headers } : {});
    return withHeaders(answer, usual);
  });

export interface CookieOptions {
  readonly path?: string;
  readonly domain?: string;
  readonly maxAge?: number;
  readonly secure?: boolean;
  readonly httpOnly?: boolean;
  readonly sameSite?: "Strict" | "Lax" | "None";
}
/** The value of a `set-cookie` header: `headers.append("set-cookie", cookie("theme", "dark"))`. */
export const cookie = (name: string, value: string, options: CookieOptions = {}): string =>
  [
    `${name}=${encodeURIComponent(value)}`,
    ...(options.maxAge === undefined ? [] : [`Max-Age=${options.maxAge}`]),
    ...(options.domain === undefined ? [] : [`Domain=${options.domain}`]),
    // A path can hold what somebody chose, and must not add to the header.
    `Path=${(options.path ?? "/").replace(/[;\s]/g, encodeURIComponent)}`,
    ...(options.httpOnly === false ? [] : ["HttpOnly"]),
    ...(options.secure === false ? [] : ["Secure"]),
    `SameSite=${options.sameSite ?? "Lax"}`,
  ].join("; ");
