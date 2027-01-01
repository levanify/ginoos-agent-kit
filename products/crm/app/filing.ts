/**
 * Saves what one form says, each time somebody clicks. Without an answer nobody knows whether it was saved. So
 * the next request has the same key. The server does it when the first one never came. Otherwise it says that
 * the key is used, the first one is asked again, and what was typed since is an edit of the record it gives.
 */
import { explain, reading } from "@agent-kit/product/effect/schema";
import { Result, Schema } from "effect";
import type { Call } from "../src/calls.ts";
import { Creates, Edits, type Kind } from "../src/model.ts";

export type Data = Readonly<Record<string, unknown>>;
/** The record as it was after a save. */
export interface Saved {
  readonly id: string;
  readonly version: number;
}
interface Request {
  /** What the form said when this was sent for the first time. */
  readonly data: Data;
  readonly call: Call;
}
/** What is known of the saves of one form. */
export interface Filing {
  readonly saved?: { readonly record: Saved; readonly data: Data };
  /** The server did one of these at most, because they share the key. Latest first, and none if all are answered. */
  readonly unanswered: readonly Request[];
}
export const nothingYet: Filing = { unanswered: [] };

/** What the form is for: a new record, or one that is there. */
export interface Form {
  readonly kind: Kind;
  readonly record?: Saved | undefined;
}

/** What a record keeps from its creation, as people call it. */
const FIXED: Readonly<Record<string, string>> = {
  private: "privacy",
  team: "team",
  dealIds: "deals",
  pipeline: "pipeline",
  followUp: "follow-up",
};
/** What an edit has to change in a record that was saved from `before`. */
function changed(before: Data, now: Data): Result.Result<Data, string> {
  const keys = Object.keys({ ...before, ...now }).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(now[key]),
  );
  const restricts =
    (keys.includes("private") && now.private) ||
    (keys.includes("team") && !before.team);
  if (restricts)
    return Result.fail(
      "This was saved already, and others can see it. That cannot be changed any more.",
    );
  // A field that is gone would be left out of the edit, and its old value would stay.
  const fixed = keys.find((key) => key in FIXED || now[key] === undefined);
  if (fixed)
    return Result.fail(
      `This was saved already. Its ${FIXED[fixed] ?? fixed} cannot be changed here.`,
    );
  return Result.succeed(Object.fromEntries(keys.map((key) => [key, now[key]])));
}
const checked = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  data: Data,
): Result.Result<S["Type"], string> =>
  Result.mapError(Schema.decodeUnknownResult(schema, reading)(data), (error) =>
    explain(error)
      .map(({ path, message }) => `${path.join(".")} ${message}`)
      .join(", "),
  );
/** However often it is sent, the server does it once, because the key stays the same. */
const request = (
  { kind, record }: Form,
  data: Data,
  key: string,
): Result.Result<Call, string> =>
  record
    ? Result.map(
        checked<(typeof Edits)[Kind]>(Edits[kind], data),
        (changes) => ({
          ...{
            method: "PATCH",
            path: `${kind}/${encodeURIComponent(record.id)}`,
          },
          ...{ data: { version: record.version, changes }, key },
        }),
      )
    : Result.map(
        checked<(typeof Creates)[Kind]>(Creates[kind], data),
        (input) => ({
          ...{ method: "POST", path: kind, data: input, key },
        }),
      );

/** What comes next: a request, or nothing any more. */
export type Step =
  | { readonly is: "ask"; readonly filing: Filing; readonly at: number }
  | { readonly is: "done"; readonly filing: Filing };

/** Somebody clicked. `key` is a new one, for when nothing waits for an answer. A failure says why nothing is sent. */
export function submit(
  filing: Filing,
  form: Form,
  data: Data,
  key: string,
): Result.Result<Step, string> {
  const { saved, unanswered } = filing;
  return Result.gen(function* () {
    const rest = saved ? yield* changed(saved.data, data) : data;
    if (saved && !unanswered.length && !Object.keys(rest).length)
      return { is: "done", filing };
    const record = saved?.record ?? form.record;
    const same = unanswered[0]?.call.key ?? key;
    const call = yield* request({ kind: form.kind, record }, rest, same);
    const waiting = [{ data, call }, ...unanswered];
    return { is: "ask", at: 0, filing: { ...filing, unanswered: waiting } };
  });
}
/** The one at `at` was saved. If somebody typed since it was sent for the first time, that is an edit of it. */
export function answered(
  { unanswered }: Filing,
  at: number,
  record: Saved,
  form: Form,
  key: string,
): Result.Result<Step, readonly [Filing, string]> {
  const sent = unanswered[at];
  const typed = unanswered[0];
  if (!sent || !typed)
    return Result.succeed({ is: "done", filing: nothingYet });
  const filing: Filing = { saved: { record, data: sent.data }, unanswered: [] };
  if (at === 0) return Result.succeed({ is: "done", filing });
  return Result.mapError(
    submit(filing, form, typed.data, key),
    (why) => [filing, why] as const,
  );
}
/** The one at `at` was refused. Left out: there was no answer. */
export function refused(
  filing: Filing,
  at: number,
  refusal?: { readonly code: string; readonly status: number },
): Step | { readonly is: "refused"; readonly filing: Filing } {
  if (refusal?.code === "key_reused" && at + 1 < filing.unanswered.length)
    return { is: "ask", at: at + 1, filing };
  // Who is not let in does not learn whether something was saved before.
  const isKnown =
    refusal && refusal.status < 500 && ![401, 403].includes(refusal.status);
  return {
    is: "refused",
    filing: isKnown ? { ...filing, unanswered: [] } : filing,
  };
}
