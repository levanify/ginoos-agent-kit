/**
 * A server on Node in front of one function from `Request` to `Response`, for a product that answers everything itself.
 * Whoever has an `App` uses `serve`.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeStream } from "node:stream/web";
import { Data, Duration, Effect, FiberSet } from "effect";

/** The address cannot be listened on, such as a port that another program has. */
export class CannotListen extends Data.TaggedError("CannotListen")<{ readonly cause: unknown }> {}

/** Whatever it fails with is logged, and answered with 500 without a word about why. */
export type WebHandler<E = never, R = never> = (request: Request) => Effect.Effect<Response, E, R>;

export interface WebServerOptions {
  /** With which people reach it: a proxy ends TLS, so the connection does not tell. */
  readonly scheme: "http:" | "https:";
  /** Believe X-Forwarded-Proto and the last X-Forwarded-For. Only behind a proxy that sets them. */
  readonly trustProxy: boolean;
  /** How long a whole request may take to arrive. Left out: five minutes, as Node has it. */
  readonly longestRequest?: Duration.Input | undefined;
}

/**
 * Longer than a load balancer keeps an idle connection (240 s on Azure, and in infra/aws of Sites). With the 5 seconds of
 * Node it now and then sends a request on one that we are closing, and answers 502.
 */
const IDLE = Duration.seconds(250);
const REQUEST = Duration.minutes(5);

/** It does not listen yet. `run` starts the answer to each request, which never fails. */
export const webServer = <E, R>(
  handler: WebHandler<E, R>,
  options: WebServerOptions,
  run: (answering: Effect.Effect<void, never, R>) => unknown,
): Server => {
  const limits = {
    requestTimeout: Duration.toMillis(options.longestRequest ?? REQUEST),
    keepAliveTimeout: Duration.toMillis(IDLE),
  };
  return createServer(limits, (incoming, outgoing) => {
    run(answer(handler, options, incoming, outgoing));
  });
};

/**
 * Listens until the scope closes. Then it takes nothing new, and waits for the requests under way, but no longer than
 * `lastAnswers`: the other half of a request may never come. Bodies stream in both directions. When somebody leaves, the
 * signal of their request says so, and the work for them goes on, so that a change is never half made.
 */
export const serveWeb = Effect.fnUntraced(function* <E, R>(
  handler: WebHandler<E, R>,
  {
    port,
    lastAnswers = "5 seconds",
    ...options
  }: WebServerOptions & { readonly port: number; readonly lastAnswers?: Duration.Input },
) {
  const run = yield* FiberSet.makeRuntime<R>();
  const server = webServer(handler, options, run);
  yield* Effect.acquireRelease(
    Effect.callback<void, CannotListen>((resume) => {
      server.once("error", (cause) => resume(Effect.fail(new CannotListen({ cause }))));
      server.listen(port, () => resume(Effect.void));
    }),
    () => stop(server, lastAnswers),
  );
  const address = server.address();
  return { port: typeof address === "object" && address ? address.port : port, server };
});

const stop = Effect.fnUntraced(function* (server: Server, longest: Duration.Input) {
  // Otherwise a connection that has just been answered stays open for minutes, and so do we.
  server.keepAliveTimeout = 1;
  yield* Effect.sleep(longest).pipe(
    Effect.andThen(Effect.sync(() => server.closeAllConnections())),
    Effect.interruptible,
    Effect.forkScoped,
  );
  yield* Effect.callback<void>((resume) => {
    server.close(() => resume(Effect.void));
  });
}, Effect.scoped);

const PLAIN = { "content-type": "text/plain" };

const answer = <E, R>(
  handler: WebHandler<E, R>,
  options: WebServerOptions,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const request = requestOf(incoming, options, whenGone(outgoing));
    if (!request) {
      outgoing.writeHead(400, PLAIN).end("Bad request\n");
      return;
    }
    const response = yield* handler(request);
    yield* send(response, incoming, outgoing);
  }).pipe(
    Effect.catchCause((cause) => {
      // The visitor closed the page or the connection dropped: nobody is left to answer.
      if (outgoing.destroyed || incoming.destroyed) return Effect.void;
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(500, PLAIN).end("Something went wrong\n");
      // Without the address, which can hold a secret.
      return Effect.logError(`${incoming.method} failed:`, cause);
    }),
  );

/** Tells the work for a visitor that they have left. */
function whenGone(outgoing: ServerResponse): AbortSignal {
  const gone = new AbortController();
  outgoing.on("close", () => gone.abort());
  return gone.signal;
}

const HOST = /^[a-z0-9._-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/i;

/** Undefined when the address is not one that a browser or a proxy would send. */
function requestOf(
  incoming: IncomingMessage,
  { scheme, trustProxy }: WebServerOptions,
  signal: AbortSignal,
): Request | undefined {
  const { method = "GET", url: path = "", headers: received } = incoming;
  const host = received.host ?? "";
  // Joined as text, so check both parts: "//evil.example" or "me@evil.example" would change the host.
  if (!path.startsWith("/") || !HOST.test(host)) return undefined;
  const proto = trustProxy ? received["x-forwarded-proto"] : undefined;
  const url = `${proto === "http" || proto === "https" ? `${proto}:` : scheme}//${host}${path}`;
  if (!URL.canParse(url) || method === "TRACE" || method === "CONNECT") return undefined;

  const headers = new Headers();
  for (const [name, values] of Object.entries(incoming.headersDistinct))
    for (const value of values ?? []) headers.append(name, value);
  // One address we can vouch for, whatever the client claimed.
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  headers.set(
    "x-forwarded-for",
    (trustProxy && forwarded) || (incoming.socket.remoteAddress ?? ""),
  );

  if (method === "GET" || method === "HEAD") return new Request(url, { method, headers, signal });
  // Marks the body as being read. Otherwise Node reads and drops the rest of it, however long it is, when we answer
  // before anybody has begun.
  incoming.read(0);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same class, for which Node and the web have a type each
  const body = Readable.toWeb(incoming) as ReadableStream;
  // Fetch wants to hear that a stream is sent while the answer is not here yet.
  const init = { method, headers, signal, body, duplex: "half" };
  return new Request(url, init);
}

const send = Effect.fnUntraced(function* (
  response: Response,
  { method }: IncomingMessage,
  outgoing: ServerResponse,
) {
  outgoing.statusCode = response.status;
  for (const [name, value] of response.headers)
    if (name !== "set-cookie") outgoing.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) outgoing.setHeader("set-cookie", cookies);
  const { body } = response;
  if (!body || method === "HEAD") {
    if (body) yield* Effect.promise(() => body.cancel());
    outgoing.end();
    return;
  }
  outgoing.flushHeaders();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same class, for which Node and the web have a type each
  const sent = Readable.fromWeb(body as NodeStream);
  yield* Effect.promise(() => pipeline(sent, outgoing));
});
