// The SDK for programs that use Effect, published as `agent-mail-sdk/effect`.
import { Effect, Schema } from "effect";
import { callsOf, type Options, requestOf, type Way } from "./calls.ts";

export type * from "./types.ts";

type Brand = { readonly brand: unique symbol };
/** The server said no, with a code for programs and a sentence for people. */
export class MailRefused extends Schema.TaggedError<MailRefused, Brand>()("MailRefused", {
  code: Schema.String,
  message: Schema.String,
  status: Schema.Int,
}) {}
/** There was no answer, or none of Agent Mail. What was asked may have happened. */
export class MailUnreachable extends Schema.TaggedError<MailUnreachable, Brand>()(
  "MailUnreachable",
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}
export type MailFailure = MailRefused | MailUnreachable;
interface Asked extends Way {
  readonly Given: Effect.Effect<this["Answer"], MailFailure>;
}
const Refused = Schema.Struct({ code: Schema.String, message: Schema.String });

/** Nothing here is repeated by itself. A send above all: ask `status` with its key instead. */
export function createMail(options: Options = {}) {
  const tried = <A>(work: (signal: AbortSignal) => Promise<A>) =>
    Effect.tryPromise({
      try: work,
      catch: (cause) =>
        new MailUnreachable({
          message: cause instanceof Error ? cause.message : "No answer.",
          cause,
        }),
    });
  return callsOf<Asked>(<Answer>(path: string, body: unknown) =>
    Effect.gen(function* () {
      const [url, init] = requestOf(path, body, options);
      const res = yield* tried((signal) =>
        (options.fetch ?? globalThis.fetch)(url, { ...init, signal }),
      );
      const data = yield* tried((): Promise<unknown> => res.json());
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The server has the same types, and src/calls.ts says which call gives what.
      if (res.ok) return data as Answer;
      const { code, message } = yield* Schema.decodeUnknownEffect(Refused)(data).pipe(
        Effect.mapError(
          (cause) => new MailUnreachable({ message: "The answer is not from Agent Mail.", cause }),
        ),
      );
      return yield* new MailRefused({ code, message, status: res.status });
    }).pipe(Effect.withSpan("Mail.ask", { attributes: { path: path.split("/").at(-1) } })),
  );
}
export type Mail = ReturnType<typeof createMail>;
