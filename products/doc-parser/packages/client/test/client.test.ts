import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { type DocParser, type DocParserOptions, docParser } from "../src/index.ts";

/**
 * Answers as docling-serve 1.43 does. The shapes and failures here were seen on the real one: `live.test.ts` asks a
 * real one the same questions.
 */
type Answer = { status?: number; body: unknown; headers?: Record<string, string> };
let server: Server | undefined;
let asked: { method: string; path: string; key: string | undefined; body: string }[] = [];
afterEach(() => {
  server?.close();
  server = undefined;
  asked = [];
});

async function against(
  answer: (path: string, n: number) => Answer | Promise<Answer>,
  options: Partial<DocParserOptions> = {},
): Promise<DocParser> {
  const times = new Map<string, number>();
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const path = (req.url ?? "").split("?")[0] ?? "";
      const n = (times.get(path) ?? 0) + 1;
      times.set(path, n);
      const key = req.headers["x-api-key"];
      asked.push({
        method: req.method ?? "",
        path,
        key: typeof key === "string" ? key : undefined,
        body: Buffer.concat(chunks).toString("latin1"),
      });
      const a = await answer(path, n);
      res.writeHead(a.status ?? 200, { "content-type": "application/json", ...a.headers });
      res.end(typeof a.body === "string" ? a.body : JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return docParser({ url: `http://127.0.0.1:${port}/`, key: "k", ...options });
}

const submit = "/v1/convert/file/async";
const task = (status: string, id = "t1") => ({ body: { task_id: id, task_status: status } });
const done = (md: string, more = {}) => ({
  body: { document: { md_content: md }, status: "success", errors: [], ...more },
});
const works =
  (md: string, more = {}) =>
  (path: string, n: number) =>
    path === submit
      ? task("pending")
      : path.startsWith("/v1/status")
        ? task(n > 1 ? "success" : "started")
        : done(md, more);
const file = new TextEncoder().encode("%PDF-1.7");

describe("a file", () => {
  it("becomes markdown, with its pages", async () => {
    const p = await against(
      works("# One\n\n<!-- image -->\n\n\n\n<!-- next page 7f3a -->\n\nTwo\n"),
      { languages: ["en", "de"] },
    );
    const r = await p.parse("folder/quote.pdf", file);
    expect(r).toEqual({ text: "# One\n\nTwo", pages: ["# One", "Two"], missing: null });
    expect(asked.every((a) => a.key === "k")).toBe(true);
    expect(asked[0]?.body).toContain('filename="quote.pdf"');
    expect(asked[0]?.body.match(/name="ocr_lang"/g)).toHaveLength(2);
  });

  it("without any text is empty, and no error", async () => {
    const p = await against(works("<!-- image -->"));
    expect(await p.parse("beach.png", file)).toEqual({ text: "", pages: null, missing: null });
  });

  it("read in part says what is missing", async () => {
    const p = await against(
      works("Page one", {
        status: "partial_success",
        errors: [{ error_message: "Page 2 failed." }],
      }),
    );
    expect((await p.parse("a.pdf", file)).missing).toBe("Page 2 failed.");
  });

  it("that is broken is the fault of the file, and is asked for once", async () => {
    const p = await against(
      works("", { status: "failure", errors: [{ error_message: "Could not load it." }] }),
    );
    await expect(p.parse("a.pdf", file)).rejects.toMatchObject({
      code: "unreadable",
      message: "Could not load it.",
    });
    expect(asked.filter((a) => a.path === submit)).toHaveLength(1);
  });
});

describe("a service that fails", () => {
  it("gets the file again when a worker was lost", async () => {
    const p = await against((path, n) => {
      if (path === submit) return task("pending", `t${n}`);
      if (path === "/v1/status/poll/t1") return task("failure");
      return path.startsWith("/v1/status") ? task("success", "t2") : done("Read");
    });
    expect((await p.parse("a.pdf", file)).text).toBe("Read");
  });

  it("gets the file again when it has forgotten the task", async () => {
    const p = await against((path, n) => {
      if (path === submit) return task("pending", `t${n}`);
      if (path === "/v1/status/poll/t1")
        return { status: 404, body: { detail: "Task not found." } };
      return path.startsWith("/v1/status") ? task("success", "t2") : done("Read");
    });
    expect((await p.parse("a.pdf", file)).text).toBe("Read");
  });

  it("is given up on, so one file cannot bring down every worker for ever", async () => {
    const p = await against((path) => (path === submit ? task("pending") : task("failure")));
    await expect(p.parse("a.pdf", file)).rejects.toMatchObject({ code: "unavailable" });
    expect(asked.filter((a) => a.path === submit)).toHaveLength(3);
  });

  it("is waited for while it is busy", async () => {
    const p = await against((path, n) =>
      path === submit && n === 1
        ? { status: 503, body: "busy", headers: { "retry-after": "1" } }
        : works("Read")(path, 2),
    );
    const from = Date.now();
    expect((await p.parse("a.pdf", file)).text).toBe("Read");
    expect(Date.now() - from).toBeGreaterThan(900);
  });

  it("that cannot be reached is not the fault of the file", async () => {
    const p = docParser({ url: "http://127.0.0.1:9", timeoutMs: 700 });
    await expect(p.parse("a.pdf", file)).rejects.toMatchObject({ code: "unavailable" });
    expect(await p.ready()).toBe(false);
  });

  it("says so at once when the key is wrong", async () => {
    const p = await against(() => ({ status: 401, body: { detail: "no" } }));
    await expect(p.parse("a.pdf", file)).rejects.toMatchObject({ code: "refused" });
    expect(asked).toHaveLength(1);
  });

  it("says so when something else answers there", async () => {
    const p = await against(() => ({ body: { hello: "world" } }));
    await expect(p.parse("a.pdf", file)).rejects.toMatchObject({ code: "refused" });
  });
});

describe("many files", () => {
  it("are sent a few at a time", async () => {
    let now = 0;
    let most = 0;
    const p = await against(
      async (path) => {
        if (path === submit) most = Math.max(most, ++now);
        else if (path.startsWith("/v1/result")) now--;
        await new Promise((r) => setTimeout(r, 5));
        return works("x")(path, 2);
      },
      { atOnce: 3 },
    );
    await Promise.all(Array.from({ length: 12 }, (_, i) => p.parse(`${i}.pdf`, file)));
    expect(most).toBe(3);
  });

  it("can be called off, also while they wait for their turn", async () => {
    const p = await against((path) => (path === submit ? task("pending") : task("started")), {
      atOnce: 1,
    });
    const stop = new AbortController();
    const all = Promise.allSettled([
      p.parse("1.pdf", file, stop.signal),
      p.parse("2.pdf", file, stop.signal),
    ]);
    setTimeout(() => stop.abort(), 50);
    expect((await all).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  });
});

it("knows what it reads by the ending", async () => {
  const p = docParser({ url: "http://localhost:5001" });
  expect(["a.PDF", "b.jpeg", "c.docx", "d.tif"].every((n) => p.reads(n))).toBe(true);
  expect(["a.txt", "b.zip", "c", "pdf"].some((n) => p.reads(n))).toBe(false);
  expect(() => docParser({ url: "localhost:5001" })).toThrow(/no address/);
});

it("refuses invalid bounds before scheduling", () => {
  for (const limits of [{ timeoutMs: 0 }, { atOnce: NaN }, { maxWaiting: -1 }, { maxBytes: 0 }])
    expect(() => docParser({ url: "http://localhost", ...limits })).toThrow(/limit/);
});

it("limits queued work, counts the wait in the deadline and never submits an oversized file", async () => {
  const p = await against((path) => (path === submit ? task("pending") : task("started")), {
    atOnce: 1,
    maxWaiting: 1,
    maxBytes: file.length,
    timeoutMs: 300,
  });
  await expect(p.parse("large.pdf", new Uint8Array(file.length + 1))).rejects.toMatchObject({
    code: "unreadable",
  });
  const running = Promise.allSettled([p.parse("1.pdf", file), p.parse("2.pdf", file)]);
  await expect(p.parse("3.pdf", file)).rejects.toMatchObject({ code: "unavailable" });
  const result = await running;
  for (const item of result)
    expect(item).toMatchObject({ status: "rejected", reason: { code: "unavailable" } });
  expect(asked.filter((r) => r.path === submit)).toHaveLength(1);
});
