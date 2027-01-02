/** What only a program on Node needs: a server, standard input, and an orderly end. */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, STATUS_CODES } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { dirname } from "node:path";
// Not from the index, which also starts Redis, workers and more: that takes twice as long.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  type Layer,
  Option,
  References,
  type Scope,
  Stream,
} from "effect";
import type { ServeError } from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { Closing, type Part, sayClosing } from "./closing.ts";
import { Invalid } from "./errors.ts";
import { type App, handlerOf, type Route, route, Stopping, turnAway } from "./http.ts";
import { withLength } from "./length.ts";
import { Logs, withoutWords } from "./logs.ts";
import { answerLine } from "./mcp.ts";
import type { Entered, Product } from "./product.ts";
import { LONGEST_IDLE, LONGEST_STOP, STOPPED } from "./underway.ts";

/** What was asked before gets this long, and the rest is for reports and the database. */
const LAST_ANSWERS = Duration.seconds(5);
/** For the answer that it is too late, in milliseconds. */
const LAST_WORDS = 100;

/** Whether the program answers already. What goes wrong before is about the start, and what comes later can be about people. */
const Answering = Context.Reference<{ is: boolean }>("@miso-agent-stack/product/Answering", {
  defaultValue: () => ({ is: false }),
});
const answers = Effect.map(Answering, (now) => {
  now.is = true;
});

/** A web `Request` cannot have these: they are for proxies, and `TRACE` repeats what a browser keeps secret. */
const wrongMethodOf = <R>({ open = [], routes }: App<R>) => {
  const offered = new Set([...open, ...routes].flatMap(({ methods }) => methods));
  return {
    ...{ _tag: "WrongMethod", status: 405, code: "wrong_method" },
    ...{ message: "This method is not offered here.", headers: { allow: [...offered].join(", ") } },
  };
};
const WRONG_ADDRESS = new Invalid({ message: "This is not an address of this server." });
/** With a slash or an `@` in it, the name of the host would change the path that a route sees. */
const HOST = /^(\[[\da-f:.]+\]|[\w.-]+)(:\d*)?$/i;
/**
 * In a path that is written like this, a proxy that lets in by paths can miss where it leads. What is refused is what
 * the servers before this one refused. Plain dots are worked out, as clients do it.
 */
const TURNS = /^[^?]*(\\|\/(%2e(\.|%2e)?|\.%2e)([/?#]|$))/i;
const hasAddress = ({ originalUrl, headers }: HttpServerRequest.HttpServerRequest) =>
  /^(\/|https?:\/\/)/i.test(originalUrl) &&
  !TURNS.test(originalUrl) &&
  HOST.test(headers.host ?? "localhost");

export interface Listening {
  readonly port: number;
  readonly host: string;
}
/** Listens until the scope closes. Then it answers what was asked before, and takes nothing new. */
export const serve = <R>(
  app: App<R>,
  options: {
    readonly port: number;
    readonly host?: string;
    /** How long it answers what was asked before it stops. Less than `longestStop` of `runProduct`. Five seconds. */
    readonly lastAnswers?: Duration.Input;
  },
): Effect.Effect<Listening, ServeError, R | Scope.Scope> =>
  Effect.gen(function* () {
    const { port, host = "127.0.0.1", lastAnswers = LAST_ANSWERS } = options;
    // Nobody here speaks anything else, so a wish for it is an ordinary request.
    const http = createServer({
      shouldUpgradeCallback: () => false,
      keepAliveTimeout: Duration.toMillis(LONGEST_IDLE),
    });
    const wrongMethod = wrongMethodOf(app);
    http.on("connect", (_, socket) => {
      // Node leaves the connection to us. It has to go, or the server would wait for it when it stops.
      const { allow } = wrongMethod.headers;
      const lines = ["HTTP/1.1 405 Method Not Allowed", `allow: ${allow}`, "connection: close"];
      socket.on("error", () => socket.destroy()).resume();
      socket.end(`${lines.join("\r\n")}\r\n\r\n`, () => socket.destroy());
    });
    const server = yield* NodeHttpServer.make(() => http, {
      ...{ port, host },
      // A little later than ours, so that who waits still hears that it is too late.
      gracefulShutdownTimeout: Duration.sum(
        Duration.fromInputUnsafe(lastAnswers),
        Duration.millis(2 * LAST_WORDS),
      ),
    });
    const handle = handlerOf(app);
    const late = yield* Deferred.make<void>();
    /** A handler that is not done when the time is up is left behind, or it would keep the rest from closing. */
    const inTime = Effect.fnUntraced(function* (work: Effect.Effect<Response, never, R>) {
      const answer = yield* Deferred.make<Response>();
      const isLate = Effect.andThen(
        Deferred.await(late),
        Effect.sync(() => turnAway(app, STOPPED)),
      );
      const atWork = yield* Effect.forkDetach(Effect.uninterruptible(Deferred.into(work, answer)));
      const waits = yield* Effect.forkDetach(Effect.interruptible(Deferred.into(isLate, answer)));
      return yield* Effect.interruptible(Deferred.await(answer)).pipe(
        // Who asked is gone. What the handler lets go of ends, and a write goes on.
        Effect.onInterrupt(() =>
          Effect.andThen(
            Effect.sync(() => atWork.interruptUnsafe()),
            Effect.exit(Deferred.await(answer)),
          ),
        ),
        Effect.ensuring(Effect.sync(() => waits.interruptUnsafe())),
      );
    });
    yield* server.serve(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        // It is made only of what was sent, so whatever fails in it is no mistake of ours.
        const web = yield* Effect.exit(HttpServerRequest.toWeb(request));
        const peer = Option.getOrUndefined(request.remoteAddress);
        let answer: Response;
        if (/^(CONNECT|TRACE|TRACK)$/.test(request.method)) answer = turnAway(app, wrongMethod);
        else if (Exit.isFailure(web) || !hasAddress(request)) answer = turnAway(app, WRONG_ADDRESS);
        else answer = yield* inTime(handle(web.value, peer));
        const whole = yield* Effect.promise(() => withLength(answer));
        // `HTTP/1.1 200 OK`. By itself it would be `HTTP/1.1 200 `.
        const words = whole.statusText || STATUS_CODES[whole.status];
        return HttpServerResponse.setStatus(HttpServerResponse.fromWeb(whole), whole.status, words);
      }),
    );
    const stopping = yield* Stopping;
    const closing = yield* Closing;
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const server = { name: "the server, which waits for its last answers" };
        closing.add(server);
        yield* Deferred.succeed(stopping, undefined);
        const longest = Duration.toMillis(lastAnswers);
        // A connection that had its last answer would stay open for more.
        const idle = setInterval(() => http.closeIdleConnections(), 50).unref();
        // Who sent half a request, and nothing more, does not hold it up. Everybody else gets an answer first.
        const all = setTimeout(() => {
          Deferred.doneUnsafe(late, Exit.void);
          setTimeout(() => http.closeAllConnections(), LAST_WORDS).unref();
        }, longest).unref();
        http.once("close", () => {
          closing.delete(server);
          clearInterval(idle);
          clearTimeout(all);
        });
      }),
    );
    yield* answers;
    const address = http.address();
    return { host, port: typeof address === "object" && address ? address.port : port };
  });

const encoder = new TextEncoder();
/** MCP over standard input and output. It ends with the input, when everything asked is answered. */
export const serveStdio = <R, S, E, RBy>(
  product: Product<R>,
  {
    by,
    input = process.stdin,
    output = process.stdout,
    lastAnswers = LAST_ANSWERS,
  }: {
    /** Asked for every message, because access can end while this runs. */
    readonly by: Effect.Effect<Entered<S>, E, RBy>;
    readonly input?: NodeJS.ReadableStream;
    readonly output?: NodeJS.WritableStream;
    /** How long it answers what it has read before it stops. Five seconds. */
    readonly lastAnswers?: Duration.Input;
  },
): Effect.Effect<void, E, RBy | Exclude<R, S>> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const over = yield* Deferred.make<void>();
      // Not with `node:readline`: it loses what comes before somebody reads, and ends lines at signs that JSON leaves in texts.
      const work = Stream.fromAsyncIterable(input, (error) => error).pipe(
        Stream.orDie,
        Stream.map((part) => (typeof part === "string" ? encoder.encode(part) : part)),
        Stream.decodeText,
        Stream.splitLines,
        Stream.filter((line) => line.trim() !== ""),
        Stream.interruptWhen(Deferred.await(over)),
        Stream.mapEffect(
          (line) =>
            Effect.flatMap(by, (entered) => answerLine({ product, entered, trace: null }, line)),
          { concurrency: 16, unordered: true },
        ),
        Stream.runForEach((answer) =>
          Effect.sync(() => {
            if (answer !== undefined) output.write(`${answer}\n`);
          }),
        ),
      );
      yield* answers;
      const reading = yield* Effect.forkDetach(restore(work));
      // Asked to stop, it reads nothing more, and answers what it has read.
      const finish = Deferred.succeed(over, undefined).pipe(
        Effect.andThen(Effect.interruptible(Fiber.await(reading))),
        Effect.timeoutOption(lastAnswers),
        Effect.andThen(Effect.sync(() => reading.interruptUnsafe())),
      );
      return yield* restore(Fiber.join(reading)).pipe(Effect.onInterrupt(() => finish));
    }),
  );

const TYPES: Readonly<Record<string, string>> = {
  ...{ css: "text/css", js: "text/javascript", html: "text/html; charset=utf-8" },
  ...{ json: "application/json", svg: "image/svg+xml", txt: "text/plain; charset=utf-8" },
  ...{ png: "image/png", jpg: "image/jpeg", webp: "image/webp", ico: "image/x-icon" },
  ...{ woff2: "font/woff2", wasm: "application/wasm" },
};
/** A text file of the product, read when the program starts. What a page gets of TypeScript is JavaScript. */
export function textFile(address: URL | string): string {
  const text = readFileSync(new URL(address), "utf8");
  if (!String(address).endsWith(".ts")) return text;
  return stripTypeScriptTypes(text).replace(/(from\s*"\.[^"]+)\.ts"/g, '$1.js"');
}
/** Files of a page: `files({ "/page.js": new URL("../public/page.ts", import.meta.url) })`. For `open` of an app. */
export const files = (all: Readonly<Record<`/${string}`, URL | string>>): Route[] =>
  Object.entries(all).map(([path, address]) => {
    const isText = /\.(ts|js|css|html|json|svg|txt)$/.test(String(address));
    const body = isText ? textFile(address) : new Uint8Array(readFileSync(new URL(address)));
    const type = TYPES[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream";
    return route("GET", `/${path.slice(1)}`, () =>
      Effect.succeed(new Response(body, { headers: { "content-type": type } })),
    );
  });

/** What failed as expected says itself what to do. Of a mistake of ours the whole cause helps. */
const why = (cause: Cause.Cause<unknown>) => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return error instanceof Error && error.message ? error.message : Cause.pretty(cause);
};
/**
 * The whole program. `main` starts it, such as with `serve`, and may end by itself with `ends`. When the host asks it to
 * stop, it closes `main` first and then the layer. What takes longer than `longestStop`, which is eight seconds, is cut
 * off, and the program ends with 1. The log of a mistake says where it was, and with `logs: "whole"` also the message of
 * the error, which can be what a person wrote.
 */
export function runProduct<R, E, E2>(
  main: Effect.Effect<unknown, E, R | Scope.Scope>,
  layer: Layer.Layer<R, E2>,
  {
    ends = false,
    longestStop = LONGEST_STOP,
    logs = "places",
  }: {
    readonly ends?: boolean;
    readonly longestStop?: Duration.Input;
    readonly logs?: "places" | "whole";
  } = {},
): void {
  const stopping = Deferred.makeUnsafe<void>();
  const answering = { is: false };
  const closing = new Set<Part>();
  const isWhole = () => logs === "whole" || !answering.is;
  // Outside of every effect, such as in a callback of a library. Node would print all of it.
  process.once("uncaughtException", (error) => {
    console.error(isWhole() ? error : `The program broke: ${withoutWords(Cause.die(error))}`);
    process.exit(1);
  });
  const last = () => {
    setTimeout(() => {
      const what = sayClosing(closing);
      console.error(`It took too long to stop. What was still running is lost. ${what}`);
      process.exit(1);
    }, Duration.toMillis(longestStop)).unref();
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, last);
  const program = Effect.scoped(ends ? main : Effect.andThen(main, Effect.never)).pipe(
    Effect.provide(layer),
    Effect.provideService(Stopping, stopping),
    Effect.provideService(Closing, closing),
    Effect.provideService(Answering, answering),
    Effect.provideService(Logs, logs),
    // Standard output can be the connection itself.
    Effect.provideService(References.LogToStderr, true),
  );
  NodeRuntime.runMain(program, {
    disableErrorReporting: true,
    teardown: (exit, end) => {
      if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return end(0);
      console.error(isWhole() ? why(exit.cause) : `The program ended: ${withoutWords(exit.cause)}`);
      return end(1);
    },
  });
}

/**
 * The secret in this file, for the eyes of this user only. The first time it is made, with its folder. So a server on
 * somebody's own computer starts without any setting, and has the same key after a restart. Throws what `node:fs` throws,
 * and for an empty file, because nobody may get in without a secret.
 */
export function secretIn(file: string): string {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    // Fails if there is one already, which is then used. Another start can be as fast as this one.
    writeFileSync(file, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  const secret = readFileSync(file, "utf8").trim();
  if (!secret) throw new Error(`${file} is empty. Delete it, and the next start makes a new one.`);
  return secret;
}
