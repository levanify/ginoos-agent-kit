/** What a caller can do something about. Anything else that goes wrong is a mistake of ours. */
import type { AccessRefused } from "@agent-access/client/effect";
import { refusal } from "@miso-agent-stack/product/effect";
import { Effect } from "effect";

export class Invalid extends refusal<Invalid>()("Invalid", {
  status: 400,
  code: "invalid",
}) {}
export class Forbidden extends refusal<Forbidden>()("Forbidden", {
  status: 403,
  code: "forbidden",
}) {}
export class Missing extends refusal<Missing>()("Missing", {
  status: 404,
  code: "missing",
}) {}
export class Conflict extends refusal<Conflict>()("Conflict", {
  status: 409,
  code: "conflict",
}) {}
export interface Problem {
  readonly path: readonly PropertyKey[];
  readonly message: string;
  /** It stands for this many that are left out, because somebody can send a million. */
  readonly more?: number;
}
/** All that is wrong with an input, in one line. */
export const sayProblems = (problems: readonly Problem[]) =>
  problems
    .map(({ path, message, more }) => (more ? `and ${more} more` : path.join(".") + " " + message))
    .join(", ");
export type Refused = Invalid | Forbidden | Missing | Conflict;

/** Agent Access gave no answer. */
export class Unreachable extends refusal<Unreachable>()("Unreachable", {
  status: 502,
  code: "upstream",
}) {}
/** For `Effect.catchTags` where Agent Access is asked. */
export const accessFailures = {
  // Every action asks who may do it before it changes anything.
  AccessUnreachable: () =>
    new Unreachable({
      message: "Agent Access cannot be reached, so nothing was changed.",
      next: "Try again soon.",
    }),
  // oxlint-disable-next-line kit/no-or-die -- Agent Access refuses only a question that is wrong, which is a mistake of ours or of the settings
  AccessRefused: (error: AccessRefused) => Effect.die(error),
};
