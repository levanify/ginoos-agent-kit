import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import { type DocParser, type DocParserOptions, docParser } from "../src/index.ts";

/**
 * Answers as docling-serve 1.43 does. The shapes and failures here were seen on the real one: `live.test.ts` asks a
 * real one the same questions.
 */
export type Answer = { status?: number; body: unknown; headers?: Record<string, string> };
export type Asked = { method: string; path: string; key: string | undefined; body: string };

export const SUBMIT = "/v1/convert/file/async";
export const file = new TextEncoder().encode("%PDF-1.7");
export const task = (status: string, id = "t1") => ({
  body: { task_id: id, task_status: status },
});
export const done = (md: string, more = {}) => ({
  body: { document: { md_content: md }, status: "success", errors: [], ...more },
});
/** Takes a file, is at work when asked for the first time, and then has the text. */
export const works =
  (md: string, more = {}) =>
  (path: string, n: number) =>
    path === SUBMIT
      ? task("pending")
      : path.startsWith("/v1/status")
        ? task(n > 1 ? "success" : "started")
        : done(md, more);

/** A service over real HTTP. `answer` gets the path, and how many times it was asked for. */
export async function standIn(
  answer: (path: string, n: number) => Answer | Promise<Answer>,
  options: Partial<DocParserOptions> = {},
): Promise<{ parser: DocParser; asked: Asked[]; url: string }> {
  const asked: Asked[] = [];
  const server = createServer(async (req, res) => {
    const body = (await req.toArray()).join("");
    const path = (req.url ?? "").split("?")[0] ?? "";
    const key = req.headers["x-api-key"];
    asked.push({
      method: req.method ?? "",
      path,
      key: typeof key === "string" ? key : undefined,
      body,
    });
    const a = await answer(path, asked.filter((earlier) => earlier.path === path).length);
    res.writeHead(a.status ?? 200, { "content-type": "application/json", ...a.headers });
    res.end(typeof a.body === "string" ? a.body : JSON.stringify(a.body));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  // A test process ends without waiting for it.
  server.unref();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { parser: docParser({ url: `${url}/`, key: "k", ...options }), asked, url };
}

/** A service inside the test, for a clock that the test moves. Whoever asks without a pause is stopped. */
export function inside(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  let asked = 0;
  return ((input, init = {}) =>
    new Promise((resolve, reject) => {
      if (++asked > 5000) throw new Error("It asks again and again.");
      init.signal?.throwIfAborted();
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      void Promise.resolve()
        .then(() => answer(String(input), init))
        .then(resolve, reject);
    })) satisfies typeof fetch;
}

/** How many random cases. At night there are more: `RUNS=5000 pnpm test`. */
export const runs = (usual: number) => ({ numRuns: Number(process.env.RUNS ?? usual) });

/** From here on hours pass at once, for `parse` and its deadline too. */
export function fastClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new DOMException("The time is up.", "TimeoutError")), ms);
    return stop.signal;
  });
}
/** What became of it, after as much time as it wants. */
export async function settled<T>(work: Promise<T>): Promise<PromiseSettledResult<T>> {
  let result: PromiseSettledResult<T> | undefined;
  void Promise.allSettled([work]).then(([r]) => {
    result = r;
  });
  while (!result) {
    // Reading a body takes some turns, and no time. The clock moves when nothing else is left to do.
    for (let turn = 0; turn < 4; turn++) await new Promise((next) => setImmediate(next));
    if (!result) vi.advanceTimersToNextTimer();
  }
  return result;
}
