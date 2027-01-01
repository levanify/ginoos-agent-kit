// The only file that knows how Node serves HTTP. The rest of the server has requests and answers of the web.
import { createServer } from "node:http";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Fiber, FiberSet } from "effect";
import { HttpBody, HttpServerRequest, HttpServerResponse } from "effect/http";
import { AnswerBroke, kindOf } from "./failures.ts";

const whole = (said: Response) =>
  Effect.tryPromise({
    try: () => said.arrayBuffer(),
    catch: (cause) => new AnswerBroke({ reason: kindOf(cause) }),
  });

type Place = { readonly port: number; readonly host: string };
/**
 * Listens until the scope closes. Then it takes nothing new and ends what runs, so that no send stays unclear. A
 * browser that leaves changes nothing about what it asked for: that goes on to its end.
 */
export const listen = Effect.fn("Http.listen")(function* <E, R>(
  { port, host }: Place,
  answer: (request: Request) => Effect.Effect<Response, E, R>,
) {
  const work = yield* FiberSet.make<Response, E>();
  yield* Effect.addFinalizer(() => FiberSet.awaitEmpty(work));
  const http = createServer();
  const server = yield* NodeHttpServer.make(() => http, {
    port,
    host,
    gracefulShutdownTimeout: "1 minute",
  });
  yield* server.serve(
    Effect.gen(function* () {
      const asked = yield* HttpServerRequest.HttpServerRequest;
      const request = yield* HttpServerRequest.toWeb(asked);
      const running = yield* FiberSet.run(work, answer(request));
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
  const address = http.address();
  return typeof address === "object" && address ? address.port : port;
});
