/** What the answers of the service mean. A file may have taken over the worker that read it, so they are not trusted. */
import { Duration, Option, Predicate, Result, Schema } from "effect";
import { hasPages } from "./endings.ts";
import { FileLost, FileUnreadable, NoAnswer, ParserRefused } from "./failures.ts";

export interface Parsed {
  /** Markdown. Empty when there is nothing to read, as in a photo of a landscape. */
  text: string;
  /** The same by page, for formats that have pages. */
  pages: string[] | null;
  /** Why some of it is missing, when only part of the file could be read. */
  missing: string | null;
}

export const PAGE_BREAK = "<!-- next page 7f3a -->";

const Task = Schema.Struct({
  task_id: Schema.String,
  task_status: Schema.String,
  error_message: Schema.optionalKey(Schema.Unknown),
});
export type Task = typeof Task.Type;

const Finished = Schema.Struct({
  status: Schema.Literals(["success", "partial_success", "failure", "skipped"]),
  errors: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.ObjectKeyword))),
  document: Schema.optionalKey(Schema.Unknown),
});

/** The body of an answer. Null is an endless one. */
export type Body = string | null;
/** None if a document parser does not talk like that. */
export type Reading<A> = (body: Body) => Result.Result<Option.Option<A>, FileUnreadable>;

export const taskOf: Reading<Task> = (body) => Result.succeed(taskIn(body));
const taskIn = Schema.decodeUnknownOption(Schema.fromJsonString(Task));
const finishedIn = Schema.decodeUnknownOption(Schema.fromJsonString(Finished));

export const isAtWork = (task: Task) =>
  task.task_status === "pending" || task.task_status === "started";

/** Why a task failed, if it did. A broken file is a task that succeeded, so this was the service. */
export const lostBy = (task: Task): FileLost | undefined => {
  if (task.task_status !== "failure") return undefined;
  const why = task.error_message;
  return new FileLost({ why: Predicate.isString(why) ? why : "no reason given" });
};

/** The text of a file with this name. */
export const parsedOf =
  (name: string): Reading<Parsed> =>
  (body) => {
    if (body === null) return unreadable("The file holds too much text.");
    // A file that is an archive of documents, whatever its name says, comes back as an archive of texts.
    if (body.startsWith("PK\u0003\u0004"))
      return unreadable("The file is an archive of several documents.");
    const finished = Option.getOrUndefined(finishedIn(body));
    if (!finished) return Result.succeedNone;
    const { status, document } = finished;
    const errors = (finished.errors ?? [])
      .map((e) => (Predicate.hasProperty(e, "error_message") ? e.error_message : undefined))
      .filter(Predicate.isString);
    const read = status === "success" || status === "partial_success";
    const said = Predicate.hasProperty(document, "md_content") ? document.md_content : undefined;
    // A file that was read has a text, if only an empty one. Otherwise it would pass for a file without any.
    const mayBeEmpty = Predicate.isNullish(said) && (!read || errors.some(Boolean));
    if (!Predicate.isString(said) && !mayBeEmpty) return Result.succeedNone;

    const why = [...new Set(errors)]
      .filter(Boolean)
      .join(" ")
      .replace(/\b[0-9a-f]{64}\b/g, "it")
      .slice(0, 300);
    const pages = (Predicate.isString(said) ? said : "").split(PAGE_BREAK).map(tidy);
    const text = pages.filter(Boolean).join("\n\n");
    if (!read || (!text && why)) return unreadable(why || "The document parser cannot read it.");
    return Result.succeedSome({
      text,
      pages: hasPages(name) ? pages : null,
      missing: status === "partial_success" ? why || "Some of it could not be read." : null,
    });
  };

const unreadable = (message: string) => Result.fail(new FileUnreadable({ message }));

const tidy = (s: string) =>
  s
    .replace(/<!-- image -->/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** What a status that is not a success means. `sent` says whether a file went with the request. */
export function refusalOf(answer: {
  readonly status: number;
  readonly said: string;
  readonly retryAfter: string | null;
  readonly sent: boolean;
}): FileUnreadable | ParserRefused | FileLost | NoAnswer {
  const { status, said } = answer;
  if (status === 401 || status === 403)
    return new ParserRefused({ message: "The document parser does not accept the key." });
  if (status === 413) return new FileUnreadable({ message: "The file is too large." });
  // A task that is gone was lost with a worker or the queue.
  if (status === 404 && !answer.sent) return new FileLost({ why: said });
  if (status !== 429 && status < 500)
    return new ParserRefused({ message: `The document parser said ${status}: ${said}` });
  const seconds = Number(answer.retryAfter);
  return new NoAnswer({
    why: `it said ${status}: ${said}`,
    wish: Duration.seconds(Number.isFinite(seconds) ? Math.max(0, seconds) : 0),
  });
}
