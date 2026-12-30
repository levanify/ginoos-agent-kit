/**
 * Turns a file into text through the document parser: a service of its own that reads layout, tables, scans and
 * pictures. Products use this and nothing of the engine behind it (Docling), so the engine can change under them.
 *
 * Web APIs only and no dependencies: it runs in Node, Bun, Workers and browsers.
 */

import { ENDINGS, endingOf } from "./endings.ts";

export interface DocParserOptions {
  /** Where the service answers, like `http://localhost:5001`. */
  url: string;
  /** The key of the service, if it has one. */
  key?: string | undefined;
  /**
   * Languages in scans and pictures, most likely first, like `["en", "zh-Hans"]`. The service must have them.
   * Without this it uses the ones it is set up with.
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

export interface Parsed {
  /** Markdown. Empty when there is nothing to read, as in a photo of a landscape. */
  text: string;
  /** The same by page, for formats that have pages. */
  pages: string[] | null;
  /** Why some of it is missing, when only part of the file could be read. */
  missing: string | null;
}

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

const PAGE_BREAK = "<!-- next page 7f3a -->";
/**
 * A worker that is stopped half way does not hand its file to another: the service reports a failure, as it does
 * when a setting is wrong. So a failed file is sent again. If it was the file that brought the worker down, it must
 * not bring down one after the other for ever.
 */
const ATTEMPTS = 3;
const POLL_SECONDS = 5;
/** The largest file of the service, and the most text taken from it: a small file can unfold into any amount. */
const MOST_BYTES = 209_715_200;

interface Task {
  id: string;
  status: string;
  error: string;
}
interface Result {
  status: (typeof FINISHED)[number];
  text: string;
  errors: string[];
}
const FINISHED = ["success", "partial_success", "failure", "skipped"] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isAtWork = (task: Task) => task.status === "pending" || task.status === "started";
const isNone = (v: unknown) => v === null || v === undefined;

/** What the service said, or undefined if a document parser does not talk like that. Null is an endless answer. */
function taskOf(body: string | null): Task | undefined {
  const v = fromJson(body);
  if (!isObject(v) || typeof v.task_id !== "string" || typeof v.task_status !== "string") return;
  const error = typeof v.error_message === "string" ? v.error_message : "no reason given";
  return { id: v.task_id, status: v.task_status, error };
}
function resultOf(body: string | null): Result | undefined {
  if (body === null) throw new DocParserError("unreadable", "The file holds too much text.");
  // A file that is an archive of documents, whatever its name says, comes back as an archive of texts.
  if (body.startsWith("PK\u0003\u0004"))
    throw new DocParserError("unreadable", "The file is an archive of several documents.");
  const v = fromJson(body);
  if (!isObject(v)) return;
  const status = FINISHED.find((s) => s === v.status);
  const said = v.errors ?? [];
  if (!status || !Array.isArray(said) || !said.every(isObject)) return;
  const errors = said.flatMap((e) => (typeof e.error_message === "string" ? e.error_message : []));
  const text = isObject(v.document) ? v.document.md_content : undefined;
  if (typeof text === "string") return { status, text, errors };
  // A file that was read has a text, if only an empty one. Otherwise it would pass for a file without any.
  const read = status === "success" || status === "partial_success";
  if (!isNone(text) || (read && !errors.some(Boolean))) return;
  return { status, text: "", errors };
}
function fromJson(body: string | null): unknown {
  try {
    return body === null ? undefined : JSON.parse(body);
  } catch {
    return undefined;
  }
}

class Gone extends Error {}

export function docParser(options: DocParserOptions): DocParser {
  const url = address(options.url);
  const headers = headersFor(options.key);
  const send = options.fetch ?? fetch;
  const { atOnce = 4, maxWaiting = 32, maxBytes = MOST_BYTES, timeoutMs = 3600000 } = options;
  if (
    ![atOnce, maxWaiting, maxBytes, timeoutMs].every(Number.isSafeInteger) ||
    atOnce < 1 ||
    maxWaiting < 0 ||
    maxBytes < 1 ||
    timeoutMs < 1 ||
    timeoutMs > 2147483647
  )
    throw new DocParserError("refused", "Check the document parser limits.");
  const inLine = line(atOnce, maxWaiting);

  /** One request. Tries again while the service is busy or cannot be reached, until time is up. */
  async function ask<T>(
    path: string,
    read: (body: string | null) => T | undefined,
    signal: AbortSignal,
    body?: () => FormData,
  ): Promise<T> {
    for (let wait = 500; ; wait = Math.min(wait * 2, 15_000)) {
      let pause = wait;
      let why: string;
      try {
        signal.throwIfAborted();
        const res = await send(`${url}/v1${path}`, {
          headers,
          redirect: "manual",
          signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
          ...(body ? { method: "POST", body: body() } : {}),
        });
        if (res.ok) {
          const answer = read(await bodyOf(res, MOST_BYTES));
          if (answer) return answer;
          throw new DocParserError("refused", `${url} does not answer like a document parser.`);
        }
        const said = (await bodyOf(res, 100_000))?.slice(0, 300) ?? "";
        if (res.status === 401 || res.status === 403) {
          throw new DocParserError("refused", "The document parser does not accept the key.");
        }
        if (res.status === 413) throw new DocParserError("unreadable", "The file is too large.");
        if (res.status === 404 && !body) throw new Gone(said);
        if (res.status !== 429 && res.status < 500) {
          throw new DocParserError("refused", `The document parser said ${res.status}: ${said}`);
        }
        const seconds = Number(res.headers.get("retry-after"));
        if (Number.isFinite(seconds)) pause = Math.max(wait, Math.min(timeoutMs, seconds * 1000));
        why = `it said ${res.status}: ${said}`;
      } catch (e) {
        if (e instanceof DocParserError || e instanceof Gone || signal.aborted) throw e;
        why = e instanceof Error ? e.message : String(e);
      }
      await sleep(pause, signal, why);
    }
  }

  function form(name: string, bytes: Uint8Array): FormData {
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
    for (const l of options.languages ?? []) f.append("ocr_lang", l);
    return f;
  }

  async function attempt(name: string, bytes: Uint8Array, signal: AbortSignal): Promise<Result> {
    let task = await ask("/convert/file/async", taskOf, signal, () => form(name, bytes));
    const id = encodeURIComponent(task.id);
    // The service may hold its answer back for that long. With its queue it does not and answers at once, so the
    // pause is made here: short at first, for small files, and longer for those that take minutes.
    for (let pause = 200; isAtWork(task); pause = Math.min(pause * 1.3, 3_000)) {
      const asked = Date.now();
      task = await ask(`/status/poll/${id}?wait=${POLL_SECONDS}`, taskOf, signal);
      if (isAtWork(task) && Date.now() - asked < 200)
        await sleep(pause, signal, "it is still at work");
    }
    if (task.status === "failure") throw new Gone(task.error);
    return ask(`/result/${id}`, resultOf, signal);
  }

  async function parse(name: string, bytes: Uint8Array, signal: AbortSignal): Promise<Parsed> {
    let last = "";
    for (let n = 1; n <= ATTEMPTS; n++) {
      try {
        const r = await attempt(name, bytes, signal);
        const why = [...new Set(r.errors)]
          .filter(Boolean)
          .join(" ")
          .replace(/\b[0-9a-f]{64}\b/g, "it")
          .slice(0, 300);
        const pages = r.text.split(PAGE_BREAK).map(tidy);
        const text = pages.filter(Boolean).join("\n\n");
        if (r.status === "failure" || r.status === "skipped" || (!text && why)) {
          throw new DocParserError("unreadable", why || "The document parser cannot read it.");
        }
        return {
          text,
          pages: hasPages(name) ? pages : null,
          missing: r.status === "partial_success" ? why || "Some of it could not be read." : null,
        };
      } catch (e) {
        if (!(e instanceof Gone)) throw e;
        last = e.message;
      }
    }
    throw new DocParserError(
      "unavailable",
      `The document parser gave up ${ATTEMPTS} times: ${last}`,
    );
  }

  return {
    reads: (name) => endingOf(name) !== undefined,
    async parse(name, bytes, signal) {
      signal?.throwIfAborted();
      if (bytes.length > maxBytes) throw new DocParserError("unreadable", "The file is too large.");
      const time = AbortSignal.timeout(timeoutMs);
      const budget = signal ? AbortSignal.any([signal, time]) : time;
      let leave: (() => void) | undefined;
      try {
        leave = await inLine(budget);
        budget.throwIfAborted();
        return await parse(name, bytes, budget);
      } catch (e) {
        if (e instanceof DocParserError) throw e;
        signal?.throwIfAborted();
        throw new DocParserError(
          "unavailable",
          `The document parser did not finish in time: ${e instanceof Error ? e.message : String(e)}`,
          { cause: e },
        );
      } finally {
        leave?.();
      }
    },
    async ready() {
      try {
        const signal = AbortSignal.timeout(5_000);
        return (await send(`${url}/ready`, { signal, redirect: "manual" })).ok;
      } catch {
        return false;
      }
    },
  };
}

/** Checked here, because fetch refuses these like a service that is down, and that is tried again for an hour. */
function address(url: string): string {
  const at = URL.canParse(url) ? new URL(url) : undefined;
  if (!at || !/^https?:$/.test(at.protocol) || at.username || at.password || at.search || at.hash) {
    // Without the address itself, which may hold a password.
    throw new DocParserError("refused", 'This needs an address like "http://localhost:5001".');
  }
  return at.href.replace(/\/+$/, "");
}
function headersFor(key: string | undefined): Headers {
  try {
    return new Headers(key ? { "x-api-key": key } : {});
  } catch {
    throw new DocParserError("refused", "The key of the document parser has letters no key has.");
  }
}

/** Not memory of several threads, which a Blob does not take. */
const isOurs = (bytes: Uint8Array): bytes is Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer;

/** The text of an answer, or null when it is longer than `most`. */
async function bodyOf(res: Response, most: number): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > most) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function hasPages(name: string): boolean {
  const ending = endingOf(name);
  return ending !== undefined && ENDINGS[ending].pages;
}

const tidy = (s: string) =>
  s
    .replace(/<!-- image -->/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function sleep(ms: number, signal: AbortSignal, why: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new Error(why));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

/** Lets so many in at a time. Hands out what to call when leaving. */
function line(places: number, maxWaiting: number): (signal?: AbortSignal) => Promise<() => void> {
  let free = places;
  const waiting: (() => void)[] = [];
  const leave = () => {
    const next = waiting.shift();
    if (next) next();
    else free++;
  };
  return async (signal) => {
    signal?.throwIfAborted();
    if (free > 0) free--;
    else {
      if (waiting.length >= maxWaiting)
        throw new DocParserError(
          "unavailable",
          "The parser queue is full. Keep the file and try later.",
        );
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          signal?.removeEventListener("abort", stop);
          resolve();
        };
        const stop = () => {
          waiting.splice(waiting.indexOf(go), 1);
          reject(signal?.reason);
        };
        waiting.push(go);
        signal?.addEventListener("abort", stop, { once: true });
      });
    }
    let left = false;
    return () => {
      if (!left) leave();
      left = true;
    };
  };
}
