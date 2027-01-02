// The only file that knows how Node serves HTTP. The rest of the server has requests and answers of the web.
import { createServer } from "node:http";
import { NodeHttpServer } from "@effect/platform-node";
import { Deferred, Duration, Effect, Fiber, FiberSet, Schedule } from "effect";
import { HttpBody, HttpServerRequest, HttpServerResponse } from "effect/http";
import { AnswerBroke, kindOf } from "./failures.ts";

const whole = (said: Response) =>
  Effect.tryPromise({
    try: () => said.arrayBuffer(),
    catch: (cause) => new AnswerBroke({ reason: kindOf(cause) }),
  });

/** Hosts kill a program ten seconds after they asked it to stop. The rest of them is for the database. */
const LAST_ANSWERS = Duration.seconds(6);
/** For the answer that it is unclear, once it is too late to wait for a provider. */
const LAST_WORDS = Duration.seconds(1);
/**
 * Longer than a load balancer keeps a connection that asks nothing. With the 5 seconds of Node, it now and then sends a
 * request on one that we are closing, and answers 502.
 */
const LONGEST_IDLE = Duration.seconds(250);

type Place = { readonly port: number; readonly host: string };
/**
 * Listens until the scope closes. Then it takes nothing new, and what runs has six seconds to end, so that hardly a send
 * stays unclear. After them `tooLate` is done, and what still waits has to answer without waiting. A browser that leaves
 * changes nothing about what it asked for: that goes on to its end.
 */
export const listen = Effect.fn("Http.listen")(function* <E, R>(
  { port, host }: Place,
  answer: (request: Request, tooLate: Deferred.Deferred<void>) => Effect.Effect<Response, E, R>,
) {
  const tooLate = yield* Deferred.make<void>();
  const isOver = yield* Deferred.make<void>();
  const ending = yield* FiberSet.make();
  const work = yield* FiberSet.make<Response, E>();
  yield* Effect.addFinalizer(() =>
    Effect.raceFirst(FiberSet.awaitEmpty(work), Deferred.await(isOver)),
  );
  const http = createServer({ keepAliveTimeout: Duration.toMillis(LONGEST_IDLE) });
  const server = yield* NodeHttpServer.make(() => http, {
    port,
    host,
    gracefulShutdownTimeout: Duration.sum(LAST_ANSWERS, LAST_WORDS),
  });
  yield* server.serve(
    Effect.gen(function* () {
      const asked = yield* HttpServerRequest.HttpServerRequest;
      const request = yield* HttpServerRequest.toWeb(asked);
      const running = yield* FiberSet.run(work, answer(request, tooLate));
      const said = yield* Fiber.join(running);
      const { status, headers } = said;
      if (!said.body) return HttpServerResponse.fromWeb(said);
      // Every answer is ready as a whole, so it says how long it is.
      const bytes = yield* whole(said);
      const body = new Uint8Array(bytes);
      const empty = HttpServerResponse.fromWeb(new Response(null, { status, headers }));
      const contentType = headers.get("content-type") ?? undefined;
      return HttpServerResponse.setBody(empty, HttpBody.uint8Array(body, contentType));
    }),
  );
  const lastAnswers = Effect.gen(function* () {
    yield* Effect.sleep(LAST_ANSWERS);
    yield* Deferred.succeed(tooLate, undefined);
    yield* Effect.sleep(LAST_WORDS);
    yield* Effect.sync(() => http.closeAllConnections());
    yield* Deferred.succeed(isOver, undefined);
  });
  // A connection that had its last answer would stay open for more.
  const closeIdle = Effect.sync(() => http.closeIdleConnections());
  yield* Effect.addFinalizer(() =>
    Effect.andThen(
      FiberSet.run(ending, lastAnswers),
      FiberSet.run(
        ending,
        closeIdle.pipe(
          Effect.ignoreCause({ log: true }),
          Effect.repeat(Schedule.spaced("50 millis")),
        ),
      ),
    ),
  );
  const address = http.address();
  return typeof address === "object" && address ? address.port : port;
});
