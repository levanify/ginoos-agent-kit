import { Redacted, Result } from "effect";
import { ParserRefused } from "./failures.ts";

export interface DocParserOptions {
  /** Where the service answers, like `http://localhost:5001`. */
  url: string;
  /** The key of the service, if it has one. */
  key?: string | undefined;
  /**
   * Languages in scans and pictures, most likely first, like `["en", "zh-Hans"]`. The service must have them.
   * Without this it uses the ones it is set up with. They are read whenever a file is sent, everything else once.
   */
  languages?: readonly string[] | undefined;
  /**
   * How many files this client has at the service at a time. The rest wait here. Every file that waits there is
   * held in the memory of its queue. Default 4.
   */
  atOnce?: number | undefined;
  /** Waiting files above this limit stay with the caller. Default 32. */
  maxWaiting?: number | undefined;
  /** Largest file this product accepts. Defaults to the service's 200 MiB. */
  maxBytes?: number | undefined;
  /** One deadline for the local queue, service and all retries. Default 1 hour. */
  timeoutMs?: number | undefined;
  fetch?: typeof fetch | undefined;
}

/** The same for Effect, where the key cannot end up in a log. */
export interface DocParserSettings extends Omit<DocParserOptions, "key"> {
  key?: Redacted.Redacted<string> | undefined;
}

/** The largest file of the service, and the most text taken from it: a small file can unfold into any amount. */
export const MOST_BYTES = 209_715_200;
/** A timer cannot wait longer than this. */
const MOST_MS = 2_147_483_647;

export interface Checked {
  readonly url: string;
  readonly headers: Headers;
  /** Those of the moment. A product may change them between two files. */
  readonly languages: () => readonly string[];
  readonly atOnce: number;
  readonly maxWaiting: number;
  readonly maxBytes: number;
  readonly timeoutMs: number;
}

/** Settings that can never work are refused at the start. */
export function checked(options: DocParserSettings): Result.Result<Checked, ParserRefused> {
  const { atOnce = 4, maxWaiting = 32, maxBytes = MOST_BYTES } = options;
  const { timeoutMs = 3_600_000 } = options;
  return Result.gen(function* () {
    const url = yield* address(options.url);
    const headers = yield* headersFor(options.key);
    const fits =
      [atOnce, maxWaiting, maxBytes, timeoutMs].every(Number.isSafeInteger) &&
      atOnce >= 1 &&
      maxWaiting >= 0 &&
      maxBytes >= 1 &&
      timeoutMs >= 1 &&
      timeoutMs <= MOST_MS;
    if (!fits) return yield* refused("Check the document parser limits.");
    const languages = () => options.languages ?? [];
    return { url, headers, languages, atOnce, maxWaiting, maxBytes, timeoutMs };
  });
}

const refused = (message: string) => Result.fail(new ParserRefused({ message }));

/** Checked here, because fetch refuses these like a service that is down, and that is tried again for an hour. */
function address(url: string): Result.Result<string, ParserRefused> {
  const at = URL.canParse(url) ? new URL(url) : undefined;
  if (!at || !/^https?:$/.test(at.protocol) || at.username || at.password || at.search || at.hash)
    // Without the address itself, which may hold a password.
    return refused('This needs an address like "http://localhost:5001".');
  return Result.succeed(at.href.replace(/\/+$/, ""));
}

const headersFor = (key: Redacted.Redacted<string> | undefined) =>
  Result.try({
    try: () => {
      const letters = key && Redacted.value(key);
      return new Headers(letters ? { "x-api-key": letters } : {});
    },
    // Without the cause, which may hold the key.
    catch: () =>
      new ParserRefused({ message: "The key of the document parser has letters no key has." }),
  });
