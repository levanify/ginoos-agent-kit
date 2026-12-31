/** One request to a product, over MCP. */
import { Clock, Effect, Result, Schema } from "effect";
import { createParser } from "eventsource-parser";
import { reasonOf, type Unanswered, unanswered } from "./model.ts";

/** What Sites takes, the most of all products. The same goes for answers. */
export const MOST_BYTES = 32 * 1024 * 1024;
/** Invalid request, unknown method and invalid parameters: found before anything was done. */
const REJECTED = [-32600, -32601, -32602];

const Envelope = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Literal(1),
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ code: Schema.Finite, message: Schema.String })),
});
type Envelope = typeof Envelope.Type;
const isJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
const isEnvelope = Schema.decodeUnknownResult(Envelope);

const doubt = (reason: string) => unanswered("unconfirmed", reason);
const broken = (error: unknown) => doubt(reasonOf(error));

export interface Address {
  readonly url: string;
  readonly token: string;
  /** The product logs it too, so that both sides of a call can be joined. */
  readonly trace: string;
}
export interface Question<A> {
  readonly method: string;
  readonly params: object;
  readonly answer: Schema.ConstraintDecoder<A>;
  /** The moment, in milliseconds, when nobody waits for the answer any more. */
  readonly until: number;
}

/** Asks once. Nothing here asks a second time, because nobody knows what the first one did. */
export const ask = Effect.fn("Product.ask")(function* <A>(
  address: Address,
  { method, params, answer, until }: Question<A>,
): Effect.fn.Return<A, Unanswered> {
  const left = until - (yield* Clock.currentTimeMillis);
  const reply = yield* Effect.timeoutOrElse(send(address, method, params), {
    duration: Math.max(left, 0),
    orElse: () => Effect.fail(doubt("TimeoutError")),
  });
  if (reply.error) {
    const { code, message } = reply.error;
    const outcome = REJECTED.includes(code) ? "refused" : "unconfirmed";
    return yield* unanswered(outcome, `code ${code}`, message.slice(0, 1_000));
  }
  return yield* Effect.mapError(Schema.decodeUnknownEffect(answer)(reply.result), () =>
    doubt("unexpected answer"),
  );
});

const send = Effect.fnUntraced(function* (
  { url, token, trace }: Address,
  method: string,
  params: object,
): Effect.fn.Return<Envelope, Unanswered> {
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(url, {
        ...{ method: "POST", redirect: "error", signal },
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
          authorization: `Bearer ${token}`,
          "x-kit-trace": trace,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    catch: broken,
  });
  const { ok, status, headers } = response;
  const reader = response.body?.getReader();
  const isStream = headers.get("content-type")?.startsWith("text/event-stream");
  const reply =
    ok && reader
      ? isStream
        ? firstAnswer(reader)
        : wholeAnswer(reader)
      : Effect.fail(
          unanswered(
            status === 401 || status === 403 ? "denied" : "unconfirmed",
            `status ${status}`,
          ),
        );
  // Closes the connection of an answer that goes on. Nobody waits for that.
  const close = Effect.sync(() => void reader?.cancel().catch(() => undefined));
  return yield* Effect.ensuring(reply, close);
});

type Reader = ReadableStreamDefaultReader<Uint8Array>;
/** The next piece, or nothing at the end. Counts what came. */
const piecesOf = (reader: Reader) => {
  let length = 0;
  return Effect.fnUntraced(function* (): Effect.fn.Return<Uint8Array | undefined, Unanswered> {
    const { value } = yield* Effect.tryPromise({ try: () => reader.read(), catch: broken });
    length += value?.byteLength ?? 0;
    if (length > MOST_BYTES) return yield* doubt("response too large");
    return value;
  });
};
const wholeAnswer = Effect.fnUntraced(function* (
  reader: Reader,
): Effect.fn.Return<Envelope, Unanswered> {
  const next = piecesOf(reader);
  const pieces: Uint8Array[] = [];
  for (let piece = yield* next(); piece; piece = yield* next()) pieces.push(piece);
  const json = yield* jsonIn(new TextDecoder().decode(Buffer.concat(pieces)));
  return yield* Effect.mapError(Effect.fromResult(isEnvelope(json)), () =>
    doubt("unexpected answer"),
  );
});
/** Of a stream, the first event that is an answer. Others can tell of progress. */
const firstAnswer = Effect.fnUntraced(function* (
  reader: Reader,
): Effect.fn.Return<Envelope, Unanswered> {
  const next = piecesOf(reader);
  const decoder = new TextDecoder();
  const events: string[] = [];
  const parser = createParser({ onEvent: ({ data }) => void (data && events.push(data)) });
  for (let piece = yield* next(); piece; piece = yield* next()) {
    parser.feed(decoder.decode(piece, { stream: true }));
    for (const data of events.splice(0)) {
      const found = isEnvelope(yield* jsonIn(data));
      if (Result.isSuccess(found)) return found.success;
    }
  }
  return yield* doubt("incomplete response");
});
const jsonIn = (text: string): Effect.Effect<unknown, Unanswered> =>
  Effect.mapError(Effect.fromResult(isJson(text)), () => doubt("SyntaxError"));
