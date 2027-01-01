/** What the log says of something that failed in the background. */
import { Cause, Predicate, Schema } from "effect";
import { QueryFailed } from "./errors.ts";

const isQueryFailed = Schema.is(QueryFailed);
/** As programs name their errors, such as `@app/NotFound`. */
const NAME = /^[\w$.@/:-]{1,100}$/;
/** What stands before the message in a stack, such as `TypeError [ERR_INVALID_URL]: `. */
const BEFORE_MESSAGE = /^[\w$.@/:[\] -]*$/;
const PLACE = /^ {4}at (.+ \()?(.+:\d+:\d+|<anonymous>|native|index \d+)\)?$/;

/** Where it happened. A message can have many lines that look like places, so they count only after the message. */
function placesOf({ stack = "", message }: Error): string[] {
  const at = message ? stack.indexOf(message) : stack.indexOf("\n");
  if (at < 0 || !BEFORE_MESSAGE.test(stack.slice(0, at))) return [];
  const [rest, ...lines] = stack.slice(at + message.length).split("\n");
  if (rest) return [];
  const end = lines.findIndex((line) => !PLACE.test(line));
  return lines.slice(0, end < 0 ? 5 : Math.min(end, 5));
}
const nameOf = (error: unknown) => {
  const name = Predicate.hasProperty(error, "_tag")
    ? error._tag
    : error instanceof Error && error.name;
  if (typeof name === "string" && NAME.test(name)) return name;
  return error instanceof Error ? "Error" : typeof error;
};
/** Names and places only. The words of an error can hold what somebody wrote. */
export const whyOf = (cause: Cause.Cause<unknown>): string =>
  cause.reasons
    .map((reason) => {
      if (Cause.isInterruptReason(reason)) return "interrupted";
      const error = Cause.isFailReason(reason) ? reason.error : reason.defect;
      const code = Predicate.hasProperty(error, "code") && /^\w{1,40}$/.test(String(error.code));
      // Ours never hold values.
      const said = isQueryFailed(error) ? `: ${error.message}` : "";
      const what = `${nameOf(error)}${code ? ` (${String(error.code)})` : ""}${said}`;
      return [what, ...(error instanceof Error ? placesOf(error) : [])].join("\n");
    })
    .join("\n");
