/** What the log says of something that failed in the background. */
import { Cause, Predicate, Schema } from "effect";
import { QueryFailed } from "./errors.ts";

const isQueryFailed = Schema.is(QueryFailed);
/** Names and places only. The words of an error can hold what somebody wrote. */
export const whyOf = (cause: Cause.Cause<unknown>): string =>
  cause.reasons
    .map((reason) => {
      if (Cause.isInterruptReason(reason)) return "interrupted";
      const error = Cause.isFailReason(reason) ? reason.error : reason.defect;
      const name = Predicate.hasProperty(error, "_tag")
        ? String(error._tag)
        : error instanceof Error
          ? error.name
          : typeof error;
      const code = Predicate.hasProperty(error, "code") && /^\w{1,40}$/.test(String(error.code));
      // Ours never hold values.
      const said = isQueryFailed(error) ? `: ${error.message}` : "";
      const places = error instanceof Error ? (error.stack ?? "").split("\n") : [];
      const what = `${name}${code ? ` (${String(error.code)})` : ""}${said}`;
      return [what, ...places.filter((line) => /^\s+at /.test(line)).slice(0, 5)].join("\n");
    })
    .join("\n");
