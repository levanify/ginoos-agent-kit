/** What can be wrong with the storage of files, and who hears of it. */
import { noAnswer, refuse } from "@agent-sites/core";
import { Effect, Schema } from "effect";

/** How long one file may take, with the tries of a library. A storage that is silent must not hold up work for ever. */
const LONGEST_SEND = "1 minute";

/** It does not answer, or is too busy. Nothing is wrong with what was asked, and trying again can help. */
export class Away extends Schema.TaggedError<Away, { readonly brand: unique symbol }>()("Away", {
  why: Schema.String,
}) {}

/** How systems and libraries call a connection that did not come about or was lost, and a disk with too much to do. */
const PASSES = new Set([
  ...["EAGAIN", "EAI_AGAIN", "EBUSY", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EHOSTDOWN"],
  ...["EHOSTUNREACH", "EMFILE", "ENETDOWN", "ENETUNREACH", "ENFILE", "EPIPE", "ESTALE"],
  ...["ETIMEDOUT", "REQUEST_SEND_ERROR", "UND_ERR_BODY_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT"],
  ...["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET"],
]);
/** What is wrong for a while only. A name that nobody has, or a certificate that does not fit, is a wrong setting. */
export function passing(error: unknown): string | null {
  const { code } = noAnswer(error);
  return code !== null && PASSES.has(code) ? code : null;
}
export const isBusy = (status: number) => status === 408 || status === 429 || status >= 500;

export const inTime = <A, E>(what: string, work: Effect.Effect<A, E>): Effect.Effect<A, E | Away> =>
  Effect.timeoutOrElse(work, {
    duration: LONGEST_SEND,
    orElse: () => new Away({ why: `${what} had no complete answer within a minute.` }),
  });

/** Whoever asked hears that they can try again. Why stands in the log, with the place to look at. */
export const told = <A>(place: string, work: Effect.Effect<A, Away>) =>
  Effect.catchTag(
    work,
    "Away",
    Effect.fnUntraced(function* ({ why }) {
      yield* Effect.logError(`${why} Check ${place}.`);
      return yield* refuse("unavailable", "The storage for files does not answer or is too busy.");
    }),
  );
