/**
 * Turns a file into text through the document parser: a service of its own that reads layout, tables, scans and
 * pictures. Products use this and nothing of the engine behind it (Docling), so the engine can change under them.
 *
 * Web APIs only, and no dependency but `effect`: it runs in Node, Bun, Workers and browsers. This is the entry with
 * promises. Products on Effect take `@agent-doc-parser/client/effect`.
 */

import { Cause, Effect, Exit, Option, Redacted, Result } from "effect";
import type { Parsed } from "./answers.ts";
import type { DocParserFailure } from "./failures.ts";
import { DocParser as Service } from "./service.ts";
import type { DocParserOptions } from "./settings.ts";

export type { DocParserOptions, Parsed };

export interface DocParser {
  /** By the ending of its name. Only what it reads better than plain code does. */
  reads(name: string): boolean;
  parse(name: string, bytes: Uint8Array, signal?: AbortSignal): Promise<Parsed>;
  /** Whether the service is up and can take files. */
  ready(): Promise<boolean>;
}

/**
 * - `unreadable`: the file is to blame. Trying it again gives the same answer.
 * - `unavailable`: the service is to blame. Keep the file and try later.
 * - `refused`: the key or the settings are wrong. Someone has to change them.
 */
export type DocParserErrorCode = "unreadable" | "unavailable" | "refused";

export class DocParserError extends Error {
  override name = "DocParserError";
  readonly code: DocParserErrorCode;
  constructor(code: DocParserErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

const CODES = {
  FileUnreadable: "unreadable",
  ParserUnavailable: "unavailable",
  ParserRefused: "refused",
} as const satisfies Record<DocParserFailure["_tag"], DocParserErrorCode>;

const errorOf = (failure: DocParserFailure) =>
  new DocParserError(
    CODES[failure._tag],
    failure.message,
    "cause" in failure ? { cause: failure.cause } : undefined,
  );

export function docParser(options: DocParserOptions): DocParser {
  const { key, ...others } = options;
  const made = Effect.runSync(
    Effect.result(Service.make({ ...others, key: key ? Redacted.make(key) : undefined })),
  );
  if (Result.isFailure(made)) throw errorOf(made.failure);
  const parser = made.success;
  return {
    reads: parser.reads,
    parse: (name, bytes, signal) => {
      if (signal?.aborted) return Promise.reject(signal.reason);
      return Effect.runPromiseExit(parser.parse(name, bytes), signal ? { signal } : {}).then(
        (end) => {
          if (Exit.isSuccess(end)) return end.value;
          const failure = Option.getOrUndefined(Cause.findErrorOption(end.cause));
          if (failure) throw errorOf(failure);
          signal?.throwIfAborted();
          throw Cause.squash(end.cause);
        },
      );
    },
    ready: () => Effect.runPromise(parser.ready),
  };
}
