/** Calls a CRM over HTTP, from the page or from another program on Effect. */
import { Effect, Schema } from "effect";
import { isCode, type RefusalCode } from "./codes.ts";

export interface Connection {
  readonly url: string;
  /** Leave it out in a browser that is signed in. */
  readonly token?: string | undefined;
  /** Which of their organizations a person in a browser works in. An agent has exactly one. */
  readonly organization?: string | undefined;
  /** For whom this writes. When somebody else is signed in by then, the server writes nothing. */
  readonly member?: string | undefined;
}
export interface Call {
  readonly method: string;
  /** Below /v1/. */
  readonly path: string;
  /** What to write. */
  readonly data?: unknown;
  /** A new one for each write, and the same for a retry of it. */
  readonly key?: string | undefined;
}
const Code = Schema.declare((code): code is RefusalCode => isCode(code));
/** The CRM said no. */
export class Refused extends Schema.TaggedError<
  Refused,
  { readonly brand: unique symbol }
>()("Refused", {
  code: Code,
  message: Schema.String,
  status: Schema.Number,
}) {}
/** No answer, or none that can be read. Whether a change was saved is not known, so repeat it with the same key. */
export class NoAnswer extends Schema.TaggedError<
  NoAnswer,
  { readonly brand: unique symbol }
>()("NoAnswer", {
  message: Schema.String,
  cause: Schema.Defect(),
}) {}
export const noAnswer = (cause: unknown) =>
  new NoAnswer({
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  });
const Said = Schema.Struct({
  code: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Unknown),
});

/** `answer` says what comes back. */
export const call = Effect.fn("crm.call")(function* <
  S extends Schema.ConstraintDecoder<unknown>,
>(
  { url, token, organization, member }: Connection,
  { method, path, data, key }: Call,
  answer: S,
) {
  const hasBody = data !== undefined;
  const headers = {
    ...(token && { Authorization: `Bearer ${token}` }),
    ...(organization && { "X-Organization": organization }),
    ...(hasBody && {
      "Content-Type": "application/json",
      ...(key !== undefined && { "Idempotency-Key": key }),
      ...(member && { "X-Member": member }),
    }),
  };
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(`${url}/v1/${path}`, {
        ...{ method, headers, signal },
        ...(hasBody && { body: JSON.stringify(data) }),
      }),
    catch: noAnswer,
  });
  const value: unknown = yield* Effect.tryPromise({
    try: () => response.json(),
    catch: noAnswer,
  });
  if (response.ok)
    return yield* Effect.mapError(
      Schema.decodeUnknownEffect(answer)(value),
      noAnswer,
    );
  const { code, error } = yield* Effect.mapError(
    Schema.decodeUnknownEffect(Said)(value),
    noAnswer,
  );
  return yield* new Refused({
    // A newer server may give a code that this client does not know.
    code: isCode(code) ? code : "internal",
    message: String(error),
    status: response.status,
  });
});
