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
  /** Of an answer that came and is none of CRM, such as the page of a proxy. */
  status: Schema.optional(Schema.Number),
}) {}
export const noAnswer = (cause: unknown) =>
  new NoAnswer({
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  });
/** Something answered, and not as CRM does. What it said is no help to anybody, so only the status is told. */
const unreadable = (status: number) => (cause: unknown) =>
  new NoAnswer({
    message: `This is no answer of CRM (status ${status}). Check the address, or try again soon.`,
    cause,
    status,
  });
/** Longer than the server lets one statement take, so that its own answer comes first. */
const LONGEST = "2 minutes";
const SILENT =
  "CRM did not answer within 2 minutes. If you sent a change, it may have been saved.";
const Json = Schema.fromJsonString(Schema.Unknown);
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
  const { response, text } = yield* Effect.tryPromise({
    // The signal ends the reading too, because an answer can stop in the middle.
    try: (signal) =>
      fetch(`${url}/v1/${path}`, {
        ...{ method, headers, signal },
        ...(hasBody && { body: JSON.stringify(data) }),
      }).then((response) =>
        response.text().then((text) => ({ response, text })),
      ),
    catch: noAnswer,
  }).pipe(
    Effect.timeoutOrElse({
      duration: LONGEST,
      orElse: () => Effect.fail(noAnswer(new Error(SILENT))),
    }),
  );
  const { ok, status } = response;
  const read = Effect.mapError(unreadable(status));
  const value = yield* read(Schema.decodeUnknownEffect(Json)(text));
  if (ok) return yield* read(Schema.decodeUnknownEffect(answer)(value));
  const { code, error } = yield* read(Schema.decodeUnknownEffect(Said)(value));
  return yield* new Refused({
    // A newer server may give a code that this client does not know.
    code: isCode(code) ? code : "internal",
    message:
      typeof error === "string" && error
        ? error
        : `CRM refused this and gave no reason (status ${status}).`,
    status,
  });
});
