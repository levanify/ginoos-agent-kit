// Every request that leaves this server starts here, so none follows a redirect or waits forever.
import { Context, Deferred, Effect, Layer, Schema, SchemaTransformation } from "effect";
import { kindOf, NotJson, unknownAnswer, Unreachable } from "./failures.ts";

export type Answer = {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Headers;
  readonly text: string;
};
type Ask = {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | URLSearchParams | Uint8Array<ArrayBuffer>;
  /** Until the last byte of the answer. */
  readonly seconds: number;
};

const NEVER = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"];
const Reason = Schema.Struct({
  code: Schema.optional(Schema.Unknown),
  syscall: Schema.optional(Schema.Unknown),
});
const isReason = Schema.is(Reason);
/** What `fetch` failed with, without its texts. They can name the address, and with it a search or a message. */
function unreachable(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  const reasons: unknown[] = cause instanceof AggregateError ? cause.errors : [cause];
  const known = reasons.filter(isReason);
  const before = known.filter(
    ({ code, syscall }) =>
      NEVER.includes(String(code)) || ["connect", "getaddrinfo"].includes(String(syscall)),
  );
  const connected = !reasons.length || before.length < reasons.length;
  const code = known[0]?.code;
  const reason =
    typeof code === "string" || typeof code === "number" ? String(code) : kindOf(error);
  return new Unreachable({ connected, reason });
}

/**
 * Done when the server stops and can wait for no provider any more. Then a request on its way ends like one without an
 * answer, so that whoever asked hears now that it is unclear. One that did not begin yet never does.
 */
export const TooLate = Context.Reference<Deferred.Deferred<void>>(
  "agent-mail-sdk/outside/TooLate",
  {
    defaultValue: () => Deferred.makeUnsafe(),
  },
);
const STOPPED = "stopped";
const isUnreachable = Schema.is(Unreachable);
/** Whether only a stop of ours ended it, which says nothing about the provider. */
export const isOurStop = (failure: unknown) => isUnreachable(failure) && failure.reason === STOPPED;

export class Outside extends Context.Service<
  Outside,
  { readonly ask: (url: URL, about: Ask) => Effect.Effect<Answer, Unreachable> }
>()("agent-mail-sdk/outside") {}
/** `given` is for tests. The `fetch` of the program is looked up for every request. */
export const outsideLayer = (given?: typeof fetch) =>
  Layer.succeed(
    Outside,
    Outside.of({
      ask: Effect.fn("Outside.ask")(function* (url, { seconds, ...init }) {
        // Neither the path nor the query, because both can hold what somebody searched for.
        yield* Effect.annotateCurrentSpan({ host: url.host, method: init.method ?? "GET" });
        const late = yield* TooLate;
        const stopped = (connected: boolean) =>
          Effect.fail(new Unreachable({ connected, reason: STOPPED }));
        if (yield* Deferred.isDone(late)) return yield* stopped(false);
        const send = given ?? globalThis.fetch;
        const answer = yield* Effect.tryPromise({
          try: (signal) =>
            send(url, { ...init, redirect: "error", signal }).then((res) =>
              res
                .text()
                .then((text) => ({ status: res.status, ok: res.ok, headers: res.headers, text })),
            ),
          catch: unreachable,
        }).pipe(
          Effect.raceFirst(Effect.andThen(Deferred.await(late), stopped(true))),
          Effect.interruptible,
          Effect.timeoutOrElse({
            duration: seconds * 1000,
            orElse: () => Effect.fail(new Unreachable({ connected: true, reason: "timeout" })),
          }),
        );
        yield* Effect.annotateCurrentSpan({ status: answer.status });
        return answer;
      }),
    }),
  );

/** Reads an answer in the shape of `schema`. Why it does not fit is not said, because that quotes mail. */
export const shaped = <A>(schema: Schema.ConstraintDecoder<A>) => {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema));
  return (text: string) => Effect.mapError(decode(text || "{}"), unknownAnswer);
};
/** A number that a provider may also write as a text. */
export const numeric = Schema.Unknown.pipe(
  Schema.decodeTo(
    Schema.Finite,
    SchemaTransformation.transform({ decode: Number, encode: (n: number): unknown => n }),
  ),
);
/** Reads a text that came from outside and is checked later. */
export const parsed = (text: string) =>
  Effect.mapError(
    Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text),
    (cause) => new NotJson({ reason: kindOf(cause) }),
  );
