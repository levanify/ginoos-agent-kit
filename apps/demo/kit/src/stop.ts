import { Schema } from "effect";

/** Something to tell whoever runs this, and not a mistake in this program. `next` is what they can do. */
export class Stop extends Schema.TaggedError<Stop, { readonly brand: unique symbol }>()("Stop", {
  reason: Schema.Literals([
    "command",
    "file",
    "needed",
    "port",
    "running",
    "not started",
    "download",
    "access",
  ]),
  message: Schema.String,
  next: Schema.optionalKey(Schema.String),
  /** What went wrong first, for whoever looks for a mistake. Nobody is shown it. */
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
/** Somebody pressed Escape or Ctrl+C at a question. */
export class Left extends Schema.TaggedError<Left, { readonly brand: unique symbol }>()(
  "Left",
  /** When the question itself broke, such as in a terminal that is gone. */
  { cause: Schema.optionalKey(Schema.Defect()) },
) {}
export const textOf = ({ message, next }: Stop) => (next ? `${message} ${next}` : message);
/** What an error of somebody else says by itself. */
export const why = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
