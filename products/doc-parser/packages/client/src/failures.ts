/** An edge of the shared product package can answer with the three kinds as they are: they have what a refusal has. */
import { Effect, Schema } from "effect";

/** What to do next, in words that a person or an agent can follow. The same for every failure of a kind. */
const next = (advice: string) =>
  Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(advice)));

/** The file is to blame. Trying it again gives the same answer. */
export class FileUnreadable extends Schema.TaggedError<
  FileUnreadable,
  { readonly brand: unique symbol }
>()(
  "FileUnreadable",
  {
    message: Schema.String,
    next: next("Keep the file and note why. The same file fails again."),
  },
  { httpApiStatus: 422 },
) {
  readonly status = 422;
  readonly code = "unreadable";
}

/** The service is to blame. */
export class ParserUnavailable extends Schema.TaggedError<
  ParserUnavailable,
  { readonly brand: unique symbol }
>()(
  "ParserUnavailable",
  {
    message: Schema.String,
    next: next("Keep the file and try later."),
    cause: Schema.optionalKey(Schema.Defect()),
  },
  { httpApiStatus: 503 },
) {
  readonly status = 503;
  readonly code = "unavailable";
}

/** The key, the address or the limits are wrong. */
export class ParserRefused extends Schema.TaggedError<
  ParserRefused,
  { readonly brand: unique symbol }
>()(
  "ParserRefused",
  {
    message: Schema.String,
    next: next("Keep the file. A person has to fix the address, the key or the limits."),
  },
  { httpApiStatus: 500 },
) {
  readonly status = 500;
  readonly code = "refused";
}

export type DocParserFailure = FileUnreadable | ParserUnavailable | ParserRefused;

/** The service lost the file with a worker or its queue. It is sent again. */
export class FileLost extends Schema.TaggedError<FileLost, { readonly brand: unique symbol }>()(
  "FileLost",
  { why: Schema.String },
) {}

/** The service is busy or cannot be reached. The request is sent again, after `wish` if that is longer than usual. */
export class NoAnswer extends Schema.TaggedError<NoAnswer, { readonly brand: unique symbol }>()(
  "NoAnswer",
  { why: Schema.String, wish: Schema.Duration },
) {}
