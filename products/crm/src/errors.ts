/** What a caller can do something about. Anything else that goes wrong is a defect: it is logged, and nobody outside sees it. */
import { refusal } from "@miso-agent-stack/product/effect";
import { Schema } from "effect";
import { REFUSALS, type RefusalCode } from "./codes.ts";

/** The code and its status always go together. */
const as = <const Code extends RefusalCode>(code: Code) => ({
  code,
  status: REFUSALS[code],
});

/** What was asked does not fit, or breaks a rule of a record. */
export class Invalid extends refusal<Invalid>()("Invalid", as("invalid")) {}
export class Unauthorized extends refusal<Unauthorized>()("Unauthorized", as("unauthorized")) {}
export class SignedOut extends refusal<SignedOut>()("SignedOut", as("signed_out")) {}
export class Forbidden extends refusal<Forbidden>()("Forbidden", as("forbidden")) {}
/** The same for a hidden record, one of another organization and one that never was. */
export class NotFound extends refusal<NotFound>()("NotFound", as("not_found")) {}
export class Unsupported extends refusal<Unsupported>()("Unsupported", as("unsupported")) {}
export class Stale extends refusal<Stale>()("Stale", as("stale")) {}
export class KeyReused extends refusal<KeyReused>()("KeyReused", as("key_reused")) {}
export class KeyWithdrawn extends refusal<KeyWithdrawn>()("KeyWithdrawn", as("key_withdrawn")) {}
export class TooLarge extends refusal<TooLarge>()("TooLarge", as("too_large")) {}
export class NotJson extends refusal<NotJson>()("NotJson", as("not_json")) {}
/** What the outside hears of a mistake of ours. The log has the rest. */
export class Broken extends refusal<Broken>()("Broken", as("internal")) {}
/** Agent Access does not answer. That can happen to every action, so none lists it. */
export class AccessAway extends refusal<AccessAway>()("AccessAway", as("unavailable")) {
  readonly anywhere = true;
}

/** A file of the page is missing. That is a mistake of ours: `pnpm build` makes them all. */
export class PageMissing extends Schema.TaggedError<
  PageMissing,
  { readonly brand: unique symbol }
>()("PageMissing", { file: Schema.String, cause: Schema.Defect() }) {}

/** Why a program ends before it did anything. It says what whoever started it can do. */
export class CannotRun extends Schema.TaggedError<CannotRun, { readonly brand: unique symbol }>()(
  "CannotRun",
  { message: Schema.String },
) {}
