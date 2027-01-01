/** What the client says to the service: takes a file there, waits for it, and fetches the text. */
import { Cause, Duration, Effect, Option, Ref, Schedule } from "effect";
import {
  isAtWork,
  lostBy,
  PAGE_BREAK,
  parsedOf,
  type Reading,
  refusalOf,
  taskOf,
} from "./answers.ts";
import { hasPages } from "./endings.ts";
import {
  type DocParserFailure,
  type FileLost,
  NoAnswer,
  ParserRefused,
  ParserUnavailable,
} from "./failures.ts";
import { type Checked, MOST_BYTES } from "./settings.ts";

/**
 * A worker that is stopped half way does not hand its file to another: the service reports a failure, as it does
 * when a setting is wrong. So a failed file is sent again. If it was the file that brought the worker down, it must
 * not bring down one after the other for ever.
 */
const ATTEMPTS = 3;
const POLL_SECONDS = 5;
export const TIME_IS_UP = "The operation was aborted due to timeout";

export interface Connection {
  readonly settings: Checked;
  readonly send: typeof fetch;
  /** Why the file is not finished, for the message when the time is up. */
  readonly waitsFor: Ref.Ref<string>;
}

export const convert = Effect.fnUntraced(
  function* (to: Connection, name: string, bytes: Uint8Array) {
    const form = () => formOf(name, bytes, to.settings.languages());
    let task = yield* ask(to, "/convert/file/async", taskOf, form);
    const id = encodeURIComponent(task.task_id);
    // The service may hold its answer back for that long. With its queue it does not and answers at once, so the
    // pause is made here: short at first, for small files, and longer for those that take minutes.
    for (let pause = 200; isAtWork(task); pause = Math.min(pause * 1.3, 3_000)) {
      const [took, now] = yield* Effect.timed(
        ask(to, `/status/poll/${id}?wait=${POLL_SECONDS}`, taskOf),
      );
      task = now;
      if (!isAtWork(task) || Duration.toMillis(took) >= 200) continue;
      yield* Ref.set(to.waitsFor, "it is still at work");
      yield* Effect.sleep(pause);
    }
    const lost = lostBy(task);
    if (lost) return yield* lost;
    return yield* ask(to, `/result/${id}`, parsedOf(name));
  },
  Effect.retry({ times: ATTEMPTS - 1, while: (failure) => failure._tag === "FileLost" }),
  Effect.catchTag(
    "FileLost",
    ({ why }) =>
      new ParserUnavailable({ message: `The document parser gave up ${ATTEMPTS} times: ${why}` }),
  ),
);

/** Tries again while the service is busy or cannot be reached. The whole file has a deadline too, in `service.ts`. */
const ask = <A>(to: Connection, path: string, read: Reading<A>, form?: () => FormData) =>
  askOnce(to, path, read, form).pipe(
    Effect.tapErrorTag("NoAnswer", ({ why }) => Ref.set(to.waitsFor, why)),
    Effect.retry({
      schedule: pauses.pipe(Schedule.upTo({ duration: to.settings.timeoutMs })),
      while: (failure) => failure._tag === "NoAnswer",
    }),
    Effect.catchTag("NoAnswer", ({ why }) => tooLate(why)),
  );

/** Longer each time, up to 15 seconds, or as long as the service asks for. */
const pauses = Schedule.exponential("500 millis").pipe(
  Schedule.setInputType<DocParserFailure | FileLost | NoAnswer>(),
  Schedule.modifyDelay(({ duration, input }) =>
    Effect.succeed(
      Duration.max(
        Duration.min(duration, Duration.seconds(15)),
        input._tag === "NoAnswer" ? input.wish : Duration.zero,
      ),
    ),
  ),
);

export const tooLate = (why: string) =>
  new ParserUnavailable({
    message: `The document parser did not finish in time: ${why}`,
    cause: new Cause.TimeoutError(why),
  });

const askOnce = Effect.fnUntraced(function* <A>(
  { settings, send, waitsFor }: Connection,
  path: string,
  read: Reading<A>,
  form?: () => FormData,
) {
  yield* Ref.set(waitsFor, TIME_IS_UP);
  const { url, headers } = settings;
  const res = yield* answerOf((signal) =>
    send(`${url}/v1${path}`, {
      headers,
      redirect: "manual",
      signal,
      ...(form ? { method: "POST", body: form() } : {}),
    }),
  );
  if (!res.ok)
    return yield* refusalOf({
      status: res.status,
      said: res.body?.slice(0, 300) ?? "",
      retryAfter: res.retryAfter,
      sent: form !== undefined,
    });
  const answer = yield* Effect.fromResult(read(res.body));
  if (Option.isSome(answer)) return answer.value;
  return yield* new ParserRefused({ message: `${url} does not answer like a document parser.` });
});

/** Whatever goes wrong on the way, the service did not answer. */
export const noAnswer = (why: unknown) =>
  new NoAnswer({ why: why instanceof Error ? why.message : String(why), wish: Duration.zero });

/** The whole answer to one request. Whoever stops waiting for it closes the connection. */
const answerOf = (request: (signal: AbortSignal) => Promise<Response>) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: (signal) => request(signal).then((res) => ({ res, reader: res.body?.getReader() })),
      catch: noAnswer,
    }),
    ({ reader }) =>
      reader
        ? Effect.tryPromise({ try: () => reader.cancel(), catch: noAnswer }).pipe(
            Effect.timeout("1 second"),
            // The answer is here already, or nobody waits for it any more.
            Effect.catchTag(["NoAnswer", "TimeoutError"], () => Effect.void),
          )
        : Effect.void,
    { interruptible: true },
  ).pipe(
    Effect.flatMap(({ res, reader }) =>
      Effect.map(textOf(reader, res.ok ? MOST_BYTES : 100_000), (body) => ({
        ok: res.ok,
        status: res.status,
        retryAfter: res.headers.get("retry-after"),
        body,
      })),
    ),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: "5 minutes",
      orElse: () => Effect.fail(noAnswer(TIME_IS_UP)),
    }),
  );

/** The text of an answer, or null when it is longer than `most`. */
const textOf = Effect.fnUntraced(function* (
  reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  most: number,
) {
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; reader;) {
    const { done, value } = yield* Effect.tryPromise({
      try: () => reader.read(),
      catch: noAnswer,
    });
    if (done) break;
    size += value.length;
    if (size > most) return null;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
});

function formOf(name: string, bytes: Uint8Array, languages: readonly string[]): FormData {
  const f = new FormData();
  f.append(
    "files",
    new Blob([isOurs(bytes) ? bytes : new Uint8Array(bytes)]),
    name.split(/[\\/]/).at(-1),
  );
  f.append("to_formats", "md");
  f.append("image_export_mode", "placeholder");
  f.append("include_images", "false");
  f.append("md_compact_tables", "true");
  if (hasPages(name)) f.append("md_page_break_placeholder", PAGE_BREAK);
  for (const l of languages) f.append("ocr_lang", l);
  return f;
}

/** Not memory of several threads, which a Blob does not take. */
const isOurs = (bytes: Uint8Array): bytes is Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer;
