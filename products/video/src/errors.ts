/** Why Video says no. The codes are released: programs look at them, so keep them. */
import { Invalid, refusal } from "@agent-kit/product/effect";
import { Result, Schema } from "effect";

export { Invalid, NotAllowed, NotFound } from "@agent-kit/product/effect";

export class RevisionChanged extends refusal<RevisionChanged>()("RevisionChanged", {
  ...{ status: 409, code: "changed_since" },
}) {}
export class EncoderBusy extends refusal<EncoderBusy>()("EncoderBusy", { status: 503, code: "busy" }) {}
export class RenderFailed extends refusal<RenderFailed>()("RenderFailed", {
  ...{ status: 503, code: "render_failed" },
}) {}
export class AnalysisFailed extends refusal<AnalysisFailed>()("AnalysisFailed", {
  ...{ status: 503, code: "analysis_failed" },
}) {}
/** The word for it was `limit` from the start. */
export class PayloadTooLarge extends refusal<PayloadTooLarge>()("PayloadTooLarge", {
  ...{ status: 413, code: "limit" },
}) {}

export const changed = () =>
  new RevisionChanged({ message: "Read the latest revision before applying changes." });
/** The answer of a rule that something in the request cannot be. */
export const invalid = (message: string) => Result.fail(new Invalid({ message }));
/** FFmpeg, Chromium or the disk. Whoever called it says what that means for the caller. */
export class ToolFailed extends Schema.TaggedError<ToolFailed, { readonly brand: unique symbol }>()(
  "ToolFailed",
  {
    tool: Schema.String,
    cause: Schema.Defect(),
  },
) {}
