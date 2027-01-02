import * as fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocParserError, type DocParserOptions, docParser, type Parsed } from "../src/index.ts";
import { zip } from "./documents.ts";
import { done, file, inside, runs, SUBMIT, settled, task } from "./stand-in.ts";

/**
 * What the service says is not trusted either: a file may have taken over the worker that read it. Whatever comes back,
 * parsing ends in time, with a result or with one of the three refusals.
 */
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));

type Kind = "submit" | "status" | "result";
const kindOf = (url: string): Kind =>
  url.endsWith(SUBMIT) ? "submit" : url.includes("/v1/status/") ? "status" : "result";
const GOOD: Record<Kind, unknown> = {
  submit: task("pending").body,
  status: task("success").body,
  result: done("Read").body,
};
type Reply = () => Response | Promise<Response>;

function against(replies: Partial<Record<Kind, Reply>>, options: Partial<DocParserOptions> = {}) {
  const asked: Kind[] = [];
  const parser = docParser({
    url: "http://service",
    ...options,
    fetch: inside((url) => {
      const kind = kindOf(url);
      asked.push(kind);
      return (replies[kind] ?? (() => Response.json(GOOD[kind])))();
    }),
  });
  return { parser, asked };
}
const ending = async (
  replies: Partial<Record<Kind, Reply>>,
  options?: Partial<DocParserOptions>,
) => {
  const { parser, asked } = against(replies, options);
  const from = Date.now();
  const end = await settled(parser.parse("a.pdf", file));
  const code =
    end.status === "fulfilled"
      ? "read"
      : end.reason instanceof DocParserError
        ? end.reason.code
        : `not documented: ${end.reason}`;
  return { end, code, asked, ms: Date.now() - from };
};

describe("a status of HTTP", () => {
  const RETRIED = (status: number) => status === 429 || status >= 500;
  const expected = (kind: Kind, status: number) => {
    if (status === 413) return "unreadable";
    if (RETRIED(status)) return "read";
    // A task that is gone was lost with a worker or the queue. The file is sent again, and lost again.
    return status === 404 && kind !== "submit" ? "unavailable" : "refused";
  };
  it.each(["submit", "status", "result"] as const)("has one meaning, from %s", async (kind) => {
    for (const status of [
      300, 302, 400, 401, 403, 404, 408, 413, 422, 428, 429, 430, 500, 503, 599,
    ]) {
      let first = true;
      const { code, ms } = await ending({
        [kind]: () => {
          const failing = first || !RETRIED(status);
          first = false;
          return failing ? new Response(null, { status }) : Response.json(GOOD[kind]);
        },
      });
      expect(`${status}: ${code}`).toBe(`${status}: ${expected(kind, status)}`);
      expect(ms).toBeLessThan(1000);
    }
  });
});

it("waits as long as a busy service asks for, and longer each time that it does not say", async () => {
  const busy = (times: number, headers: Record<string, string>) => {
    let n = 0;
    return () =>
      n++ < times ? new Response("busy", { status: 503, headers }) : Response.json(GOOD.submit);
  };
  expect(await ending({ submit: busy(1, { "retry-after": "7" }) })).toMatchObject({
    code: "read",
    ms: 7000,
  });
  expect(await ending({ submit: busy(4, {}) })).toMatchObject({
    code: "read",
    ms: 500 + 1000 + 2000 + 4000,
  });
});

describe("an answer nobody expects", () => {
  const says = (body: unknown) => () => Response.json(body);
  it.each([
    ["is no JSON", () => new Response("<html>Sign in</html>")],
    ["has a text that is none", says({ ...done("").body, document: { md_content: 5 } })],
    ["has errors that are none", says({ ...done("x").body, errors: [null] })],
    ["has no text, and no reason why", says({ status: "success", document: null, errors: [] })],
    ["is not finished", says({ status: "started" })],
    ["has a status of its own", says({ ...done("x").body, status: "fine" })],
  ])("that %s is the fault of the settings, at once", async (_, result) => {
    const { code, asked, ms } = await ending({ result });
    expect(code).toBe("refused");
    expect(asked).toEqual(["submit", "status", "result"]);
    expect(ms).toBeLessThan(1000);
  });

  it("that is an archive says that the file was one, and does not blame the settings", async () => {
    // Docling reads each document of an archive, also of one that is named a.docx, and sends an archive back.
    const headers = { "content-type": "application/zip" };
    const result = () => new Response(zip({ "a.md": "One", "b.md": "Two" }), { headers });
    expect((await ending({ result })).code).toBe("unreadable");
  });

  it("sends the client nowhere else", async () => {
    const elsewhere = () =>
      new Response(null, { status: 302, headers: { location: "http://elsewhere" } });
    expect((await ending({ submit: elsewhere })).code).toBe("refused");
  });
});

it("ends in time with a result or a documented refusal, whatever the service says", async () => {
  const status = fc.constantFrom(200, 200, 200, 200, 302, 400, 401, 404, 413, 422, 429, 500, 503);
  const word = fc.constantFrom("pending", "started", "success", "failure", "skipped", "x");
  const oneTask = fc.record(
    {
      task_id: fc.oneof(fc.string(), fc.constant("../../x")),
      task_status: word,
      error_message: fc.string(),
    },
    { requiredKeys: ["task_id", "task_status"] },
  );
  const oneResult = fc.record(
    {
      status: fc.constantFrom("success", "partial_success", "failure", "skipped", "started"),
      document: fc.option(fc.record({ md_content: fc.oneof(fc.string(), fc.jsonValue()) })),
      errors: fc.oneof(fc.jsonValue(), fc.array(fc.record({ error_message: fc.string() }))),
    },
    { requiredKeys: ["status"] },
  );
  const answer = (body: fc.Arbitrary<unknown>) =>
    fc.oneof(
      {
        weight: 6,
        arbitrary: fc.tuple(
          status,
          body.map((b) => JSON.stringify(b) ?? ""),
        ),
      },
      { weight: 1, arbitrary: fc.tuple(status, fc.string()) },
      { weight: 1, arbitrary: fc.constant("cut off" as const) },
      { weight: 1, arbitrary: fc.constant("no answer" as const) },
    );
  const answers = fc.record({
    submit: fc.array(answer(fc.oneof({ weight: 4, arbitrary: oneTask }, fc.jsonValue())), {
      minLength: 1,
    }),
    status: fc.array(answer(fc.oneof({ weight: 4, arbitrary: oneTask }, fc.jsonValue())), {
      minLength: 1,
    }),
    result: fc.array(answer(fc.oneof({ weight: 4, arbitrary: oneResult }, fc.jsonValue())), {
      minLength: 1,
    }),
    retryAfter: fc.oneof(fc.constant(null), fc.string(), fc.integer().map(String)).filter(isHeader),
  });
  await fc.assert(
    fc.asyncProperty(answers, async ({ retryAfter, ...said }) => {
      let blamed = false;
      const reply = (kind: Kind) => {
        let n = 0;
        return (): Response | Promise<Response> => {
          const next = said[kind][n++ % said[kind].length];
          if (next === undefined || next === "no answer") return new Promise(() => {});
          if (next === "cut off") throw new TypeError("terminated");
          const [code, body] = next;
          if (code === 413 || (kind === "result" && code === 200)) blamed = true;
          const headers = retryAfter === null ? {} : { "retry-after": retryAfter };
          return new Response(body, { status: code, headers });
        };
      };
      const timeoutMs = 60_000;
      const { end, code, ms } = await ending(
        { submit: reply("submit"), status: reply("status"), result: reply("result") },
        { timeoutMs },
      );
      expect(["read", "unreadable", "unavailable", "refused"]).toContain(code);
      expect(ms).toBeLessThanOrEqual(timeoutMs);
      if (end.status === "fulfilled") expectParsed(end.value);
      // A caller throws the file away, so the service must have said something about the file.
      if (code === "unreadable") expect(blamed).toBe(true);
    }),
    runs(50),
  );
});

function isHeader(value: string | null): boolean {
  try {
    if (value !== null) new Headers({ "retry-after": value });
    return true;
  } catch {
    return false;
  }
}
function expectParsed({ text, pages, missing }: Parsed): void {
  expect(typeof text).toBe("string");
  expect(pages?.every((page) => typeof page === "string")).toBe(true);
  expect(missing === null || missing.length > 0).toBe(true);
}
