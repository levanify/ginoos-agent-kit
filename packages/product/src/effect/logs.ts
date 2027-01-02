/** What the log says of a mistake of ours. */
import { Cause, Context, Effect } from "effect";
import { newId } from "./ids.ts";

/**
 * `places`: the names of the errors, their codes, and where in the code it was. Libraries put what they were given into
 * the message of an error, so that can be what a person wrote. `whole`: that too.
 */
export const Logs = Context.Reference<"places" | "whole">("@miso-agent-stack/product/Logs", {
  defaultValue: () => "places",
});

/** A word of a program, and not of a person. */
const isWord = (value: unknown): value is string | number =>
  typeof value === "number" || (typeof value === "string" && /^[\w$@/.:-]{1,80}$/.test(value));
/** Not those inside of Effect, which are the same for every mistake. */
const isPlace = (line: string) =>
  /^\s+at .*(:\d+:\d+|native|<anonymous>|index \d+)\)?$/.test(line) &&
  !/\/effect\/dist\/|Generator\.next/.test(line);

/** A stack repeats the message, and that can have lines that look like places. If it stands elsewhere, nothing is sure. */
function placesIn({ stack = "", message }: Error): string[] {
  const [head = ""] = stack.split(message === "" ? "\n" : message, 1);
  const rest = stack.slice(head.length + message.length);
  if (head.includes("\n") || !(rest === "" || rest.startsWith("\n"))) return [];
  return rest.split("\n").filter(isPlace).slice(0, 8);
}
function nameOf(error: object): string {
  const { _tag, name, code }: { _tag?: unknown; name?: unknown; code?: unknown } = error;
  const known = [_tag, name].find(isWord) ?? "an error without a name";
  return isWord(code) ? `${known} (${code})` : String(known);
}
/** One error and what caused it, without a word of what they say. */
function placesOf(error: unknown, deep = 0): string[] {
  if (typeof error !== "object" || error === null) return [`a ${typeof error} that was thrown`];
  const lines = [nameOf(error), ...(error instanceof Error ? placesIn(error) : [])];
  const { cause } = error as { readonly cause?: unknown };
  if (cause === undefined || deep > 4) return lines;
  const [first, ...rest] = placesOf(cause, deep + 1);
  return [...lines, `  because of ${first}`, ...rest];
}
export const withoutWords = (cause: Cause.Cause<unknown>): string =>
  cause.reasons
    .flatMap((reason) => {
      if (Cause.isInterruptReason(reason)) return [];
      return placesOf(Cause.isFailReason(reason) ? reason.error : reason.defect);
    })
    .join("\n");

/**
 * Tells the log that something of ours failed. `trace` joins it with what Miso Agent Stack says about the call. Gives a short
 * reference, for the caller to quote: the log has the same one. It is the beginning of the trace, if there is one.
 */
export const logDefect = Effect.fnUntraced(function* (
  where: string,
  cause: Cause.Cause<unknown>,
  trace?: string | null,
) {
  const what = `${where} failed${trace ? ` (trace ${trace})` : ""}`;
  const reference = (trace ?? (yield* newId)).slice(0, 8);
  const isWhole = (yield* Logs) === "whole";
  yield* (
    isWhole ? Effect.logError(what, cause) : Effect.logError(`${what}: ${withoutWords(cause)}`)
  ).pipe(Effect.annotateLogs({ reference }));
  return reference;
});
