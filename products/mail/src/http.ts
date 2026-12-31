// The only file that knows how Node serves HTTP. The rest of the server has requests and answers of the web.
import { createServer } from 'node:http'
import { NodeHttpServer } from '@effect/platform-node'
import { Effect, Fiber, FiberSet } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

type Place = { readonly port: number; readonly host: string }
/**
 * Listens until the scope closes. Then it takes nothing new and ends what runs, so that no send stays unclear. A
 * browser that leaves changes nothing about what it asked for: that goes on to its end.
 */
export const listen = Effect.fn('Http.listen')(function* <E, R>(
  { port, host }: Place,
  answer: (request: Request) => Effect.Effect<Response, E, R>,
) {
  const work = yield* FiberSet.make<Response, E>()
  yield* Effect.addFinalizer(() => FiberSet.awaitEmpty(work))
  const http = createServer()
  const server = yield* NodeHttpServer.make(() => http, { port, host, gracefulShutdownTimeout: '1 minute' })
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest)
      const running = yield* FiberSet.run(work, answer(request))
      return HttpServerResponse.fromWeb(yield* Fiber.join(running))
    }),
  )
  const address = http.address()
  return typeof address === 'object' && address ? address.port : port
})
