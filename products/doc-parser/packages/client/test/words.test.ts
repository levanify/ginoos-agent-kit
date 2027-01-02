import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocParserError, type DocParserOptions, docParser } from "../src/index.ts";
import { done, file, inside, SUBMIT, settled, task } from "./stand-in.ts";

/** What products and their logs get to see: the words of each refusal, what is asked for, and when. */
type Reply = (url: string, init: RequestInit) => Response | Promise<Response>;
const says = (status: number, body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });
const never = () => new Promise<Response>(() => {});
/** Answers well, but for what the test says. */
const service =
  (replies: { submit?: Reply; status?: Reply; result?: Reply }): Reply =>
  (url, init) => {
    if (url.endsWith(SUBMIT))
      return replies.submit?.(url, init) ?? Response.json(task("pending").body);
    if (url.includes("/status/"))
      return replies.status?.(url, init) ?? Response.json(task("success").body);
    return replies.result?.(url, init) ?? Response.json(done("Read").body);
  };
const parserFor = (
  replies: Parameters<typeof service>[0],
  options: Partial<DocParserOptions> = {},
) => docParser({ url: "http://service/base//", ...options, fetch: inside(service(replies)) });
const refusal = async (work: Promise<unknown>) => {
  const e = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(e instanceof DocParserError)) throw e;
  return { code: e.code, message: e.message };
};

describe("the words of a refusal", () => {
  it("tells what the service said about the file once, without the name that the service gave it", async () => {
    const errors = [
      { error_message: `Page 1 of ${"a1".repeat(32)} failed.` },
      { error_message: `Page 1 of ${"a1".repeat(32)} failed.` },
      { error_message: 5 },
      { error_message: "" },
      { error_message: "Too dark." },
    ];
    const parser = parserFor({ result: () => Response.json(done("", { errors }).body) });
    expect(await refusal(parser.parse("a.pdf", file))).toEqual({
      code: "unreadable",
      message: "Page 1 of it failed. Too dark.",
    });
  });

  const late = "The document parser did not finish in time: ";
  it.each<[string, Parameters<typeof service>[0]]>([
    ["The operation was aborted due to timeout", { submit: never }],
    ["it said 503: busy", { submit: () => says(503, "busy") }],
    ["it said 429: ", { status: () => says(429, "", { "retry-after": "9" }) }],
    ["it is still at work", { status: () => Response.json(task("started").body) }],
    ["No way there.", { submit: () => Promise.reject(new TypeError("No way there.")) }],
  ])("when the time is up: %s", async (why, replies) => {
    const end = parserFor(replies, { timeoutMs: 250 }).parse("a.pdf", file);
    await expect(end).rejects.toMatchObject({
      name: "DocParserError",
      code: "unavailable",
      message: late + why,
      cause: { message: why },
    });
  });

  it("when the time is up during a request, after a failure that has passed", async () => {
    let n = 0;
    const submit = () => (n++ ? never() : says(503, "busy"));
    const end = refusal(parserFor({ submit }, { timeoutMs: 700 }).parse("a.pdf", file));
    expect((await end).message).toBe(`${late}The operation was aborted due to timeout`);
  });

  it("when the time is up in the queue", async () => {
    const parser = parserFor({ submit: never }, { atOnce: 1, timeoutMs: 50 });
    const [, second] = await Promise.all(
      ["a.pdf", "b.pdf"].map((name) => refusal(parser.parse(name, file))),
    );
    expect(second?.message).toBe(`${late}The operation was aborted due to timeout`);
  });
});

describe("calling a file off", () => {
  it.each([["a text"], [undefined], [new Error("left")]])("gives back %s", async (reason) => {
    const stop = new AbortController();
    const work = parserFor({ submit: never }).parse("a.pdf", file, stop.signal);
    stop.abort(reason);
    const got = await work.catch((e: unknown) => e);
    if (reason === undefined) expect(got).toMatchObject({ name: "AbortError" });
    else expect(got).toBe(reason);
  });

  it("before it began asks for nothing, and comes before every other refusal", async () => {
    let asked = 0;
    const parser = docParser({
      url: "http://service",
      maxBytes: 1,
      fetch: () => {
        asked++;
        return never();
      },
    });
    await expect(parser.parse("a.pdf", file, AbortSignal.abort("left"))).rejects.toBe("left");
    expect(asked).toBe(0);
  });

  it("closes the connection, also when the answer is on its way", async () => {
    let cancelled = false;
    let begun = () => {};
    const reading = new Promise<void>((resolve) => {
      begun = resolve;
    });
    const parser = docParser({
      url: "http://service",
      fetch: (_, init) => {
        const body = new ReadableStream({
          start(c) {
            const end = () => {
              cancelled = true;
            };
            init?.signal?.addEventListener("abort", () => {
              end();
              c.error(init.signal?.reason);
            });
          },
          pull: () => begun(),
          cancel: () => {
            cancelled = true;
          },
        });
        return Promise.resolve(new Response(body));
      },
    });
    const stop = new AbortController();
    const work = parser.parse("a.pdf", file, stop.signal);
    await reading;
    stop.abort("left");
    await expect(work).rejects.toBe("left");
    expect(cancelled).toBe(true);
  });
});

it("asks with the key, follows nobody, and names the task as one part of the address", async () => {
  const asked: unknown[] = [];
  const parser = docParser({
    url: "http://service/base//",
    key: "k",
    fetch: (input, init) => {
      asked.push([
        String(input),
        init?.method,
        new Headers(init?.headers).get("x-api-key"),
        init?.redirect,
        init?.signal instanceof AbortSignal,
        init?.body instanceof FormData
          ? [...init.body].map(([k, v]) => [k, typeof v === "string" ? v : v.name])
          : null,
      ]);
      return Promise.resolve(
        service({
          submit: () => Response.json(task("pending", "../a b").body),
          status: () => Response.json(task("success", "other").body),
        })(String(input), init ?? {}),
      );
    },
  });
  await parser.parse("C:\\files\\a.docx", file);
  await parser.ready();
  const form = [
    ["files", "a.docx"],
    ["to_formats", "md"],
    ["image_export_mode", "placeholder"],
    ["include_images", "false"],
    ["md_compact_tables", "true"],
  ];
  const at = "http://service/base";
  expect(asked).toEqual([
    [`${at}/v1/convert/file/async`, "POST", "k", "manual", true, form],
    [`${at}/v1/status/poll/..%2Fa%20b?wait=5`, undefined, "k", "manual", true, null],
    [`${at}/v1/result/..%2Fa%20b`, undefined, "k", "manual", true, null],
    [`${at}/ready`, undefined, null, "manual", true, null],
  ]);
});

describe("what a product hands in", () => {
  /** The languages of each file that is sent, a busy service in between. */
  function listening() {
    const sent: unknown[] = [];
    const busy = [false, false, true, false];
    const send = inside(
      service({
        submit: (_, { body }) => {
          sent.push(body instanceof FormData ? body.getAll("ocr_lang") : body);
          return busy[sent.length - 1] ? says(503, "") : Response.json(task("pending").body);
        },
      }),
    );
    return { sent, fetch: send };
  }

  it("has the languages of the moment when a file is sent", async () => {
    const { sent, fetch } = listening();
    const languages = ["en"];
    const options: DocParserOptions = { url: "http://service", languages, fetch };
    const parser = docParser(options);
    await parser.parse("a.pdf", file);
    languages.push("fr");
    await parser.parse("a.pdf", file);
    options.languages = ["de"];
    const third = parser.parse("a.pdf", file);
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    options.languages = undefined;
    await third;
    expect(sent).toEqual([["en"], ["en", "fr"], ["de"], []]);
  });

  it("can be an object of a class that finds its values when they are asked for", async () => {
    const { sent, fetch } = listening();
    let language = "en";
    class Settings implements DocParserOptions {
      get url() {
        return "http://service";
      }
      get languages() {
        return [language];
      }
      get maxBytes() {
        return file.length;
      }
      get fetch() {
        return fetch;
      }
    }
    const parser = docParser(new Settings());
    await parser.parse("a.pdf", file);
    language = "de";
    await parser.parse("a.pdf", file);
    expect(sent).toEqual([["en"], ["de"]]);
    await expect(parser.parse("a.pdf", new Uint8Array(100))).rejects.toMatchObject({
      code: "unreadable",
    });
  });

  it("is otherwise read once, at the start", async () => {
    const { sent, fetch } = listening();
    const options: DocParserOptions = { url: "http://service", fetch };
    const parser = docParser(options);
    Object.assign(options, { url: "http://other", key: "k", maxBytes: 1, timeoutMs: 1 });
    options.fetch = () => Promise.reject(new Error("another one"));
    expect((await parser.parse("a.pdf", file)).text).toBe("Read");
    expect(sent).toEqual([[]]);
  });
});

describe("the pauses", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
  /** How long after the one before each request came. */
  async function between(replies: Parameters<typeof service>[0], timeoutMs: number) {
    const at: number[] = [];
    const parser = docParser({
      url: "http://service",
      timeoutMs,
      fetch: inside((url, init) => {
        at.push(Date.now());
        return service(replies)(url, init);
      }),
    });
    await settled(parser.parse("a.pdf", file));
    return at.slice(1).map((time, i) => time - (at[i] ?? 0));
  }

  it("of a busy service grow to fifteen seconds, and its own wish counts when it is longer", async () => {
    expect(await between({ submit: () => says(503, "") }, 70_000)).toEqual([
      500, 1000, 2000, 4000, 8000, 15_000, 15_000, 15_000,
    ]);
    const wishes = ["3", "3", "3", "3", "soon", "-1", "20"];
    let n = 0;
    const submit = () => says(503, "", { "retry-after": wishes[n++] ?? "0" });
    expect(await between({ submit }, 80_000)).toEqual([
      3000, 3000, 3000, 4000, 8000, 15_000, 20_000, 15_000,
    ]);
  });

  it("of a service that does not answer are five minutes", async () => {
    expect(await between({ submit: never }, 700_000)).toEqual([300_500, 301_000]);
  });

  it("while it is at work grow to three seconds", async () => {
    const all = await between({ status: () => Response.json(task("started").body) }, 20_000);
    expect(all.map(Math.floor)).toEqual([
      0, 200, 260, 338, 439, 571, 742, 965, 1254, 1631, 2120, 2757, 3000, 3000,
    ]);
  });
});
