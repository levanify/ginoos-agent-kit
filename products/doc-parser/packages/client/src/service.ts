/** The document parser for products on Effect. The promises in `index.ts` stand on it. */
import { Context, Effect, Layer, Ref, Semaphore } from "effect";
import type { Parsed } from "./answers.ts";
import { endingOf } from "./endings.ts";
import { type DocParserFailure, FileUnreadable, ParserUnavailable } from "./failures.ts";
import { convert, noAnswer, TIME_IS_UP, tooLate } from "./requests.ts";
import { type Checked, checked, type DocParserSettings } from "./settings.ts";

export class DocParser extends Context.Service<
  DocParser,
  {
    /** By the ending of its name. Only what it reads better than plain code does. */
    readonly reads: (name: string) => boolean;
    /** Ends in time. When it is interrupted, it gives its place back and stops the request. */
    readonly parse: (name: string, bytes: Uint8Array) => Effect.Effect<Parsed, DocParserFailure>;
    /** Whether the service is up and can take files. */
    readonly ready: Effect.Effect<boolean>;
  }
>()("@agent-doc-parser/client/service/DocParser") {
  /** Use one for all files, because the limits count for each. */
  static readonly make = Effect.fnUntraced(function* (options: DocParserSettings) {
    const settings = yield* Effect.fromResult(checked(options));
    const send = options.fetch ?? fetch;
    const inLine = yield* line(settings);

    const parse = Effect.fn("DocParser.parse")(function* (name: string, bytes: Uint8Array) {
      if (bytes.length > settings.maxBytes)
        return yield* new FileUnreadable({ message: "The file is too large." });
      const waitsFor = yield* Ref.make(TIME_IS_UP);
      return yield* convert({ settings, send, waitsFor }, name, bytes).pipe(
        inLine,
        Effect.timeoutOrElse({
          duration: settings.timeoutMs,
          orElse: () => Effect.flatMap(Ref.get(waitsFor), (why) => Effect.fail(tooLate(why))),
        }),
      );
    });

    const ready = Effect.tryPromise({
      try: (signal) => send(`${settings.url}/ready`, { signal, redirect: "manual" }),
      catch: noAnswer,
    }).pipe(
      Effect.timeout("5 seconds"),
      Effect.match({ onFailure: () => false, onSuccess: (res) => res.ok }),
      Effect.withSpan("DocParser.ready"),
    );

    return DocParser.of({ reads: (name) => endingOf(name) !== undefined, parse, ready });
  });

  /** Its older name, for the products that use it. New code takes `docParserLayer`. */
  // oxlint-disable-next-line effecttsgo/no-static-layer-on-service -- products that are installed call it, until the next big version
  static readonly layer = (options: DocParserSettings) => docParserLayer(options);
}

export const docParserLayer = (options: DocParserSettings) =>
  Layer.effect(DocParser, DocParser.make(options));

/** Lets so many in at a time, first come, first served. Whoever finds the queue full is sent away at once. */
const line = Effect.fnUntraced(function* ({ atOnce, maxWaiting }: Checked) {
  const places = yield* Semaphore.make(atOnce);
  const here = yield* Ref.make(0);
  const come = Ref.modify(here, (n) => (n < atOnce + maxWaiting ? [true, n + 1] : [false, n]));
  return <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.filterOrFail(
        come,
        (mayStay) => mayStay,
        () =>
          new ParserUnavailable({
            message: "The parser queue is full. Keep the file and try later.",
          }),
      ),
      () => places.withPermit(work),
      () => Ref.update(here, (n) => n - 1),
    );
});
