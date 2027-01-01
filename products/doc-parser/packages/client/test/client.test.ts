import { describe, expect, it } from "vitest";
import { type DocParserError, docParser } from "../src/index.ts";
import { done, file, SUBMIT, standIn, task, works } from "./stand-in.ts";

describe.concurrent("a file", () => {
  it("becomes markdown, with its pages", async () => {
    const { parser, asked } = await standIn(
      works("# One\n\n<!-- image -->\n\n\n\n<!-- next page 7f3a -->\n\nTwo\n"),
      { languages: ["en", "de"] },
    );
    const r = await parser.parse("folder/quote.pdf", file);
    expect(r).toEqual({ text: "# One\n\nTwo", pages: ["# One", "Two"], missing: null });
    expect(asked.every((a) => a.key === "k")).toBe(true);
    expect(asked[0]?.body).toContain('filename="quote.pdf"');
    expect(asked[0]?.body.match(/name="ocr_lang"/g)).toHaveLength(2);
    // Without this field there would be one page.
    expect(asked[0]?.body).toContain(
      'name="md_page_break_placeholder"\r\n\r\n<!-- next page 7f3a -->',
    );
  });

  it("of slides has no pages, because the service divides them in the wrong places", async () => {
    // What Docling 2.159 says about three slides, when it is asked to divide them.
    const { parser, asked } = await standIn((path, n) =>
      works(
        asked[0]?.body.includes("md_page_break_placeholder")
          ? "One\n\nTwo\n\n<!-- next page 7f3a -->\n\nThree\n\n<!-- next page 7f3a -->"
          : "One\n\nTwo\n\nThree",
      )(path, n),
    );
    for (const name of ["a.pptx", "a.odp", "a.key"])
      expect(await parser.parse(name, file)).toEqual({
        text: "One\n\nTwo\n\nThree",
        pages: null,
        missing: null,
      });
  });

  it("without any text is empty, and no error", async () => {
    const { parser } = await standIn(works("<!-- image -->"));
    expect(await parser.parse("beach.png", file)).toEqual({ text: "", pages: null, missing: null });
  });

  it("read in part says what is missing", async () => {
    const { parser } = await standIn(
      works("Page one", {
        status: "partial_success",
        errors: [{ error_message: "Page 2 failed." }],
      }),
    );
    expect((await parser.parse("a.pdf", file)).missing).toBe("Page 2 failed.");
  });

  it("that is broken is the fault of the file, and is asked for once", async () => {
    const { parser, asked } = await standIn(
      works("", { status: "failure", errors: [{ error_message: "Could not load it." }] }),
    );
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({
      code: "unreadable",
      message: "Could not load it.",
    });
    expect(asked.filter((a) => a.path === SUBMIT)).toHaveLength(1);
  });

  it.for([
    ["skipped", { status: "skipped" }],
    ["read, but for a reason empty", { errors: [{ error_message: "No page could be read." }] }],
    ["not read, without a reason", { status: "failure", document: null }],
  ] as const)("that is %s never passes for an empty one", async ([, more]) => {
    const { parser } = await standIn(works("", more));
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({ code: "unreadable" });
  });
});

describe.concurrent("a service that fails", () => {
  it("gets the file again when a worker was lost", async () => {
    const { parser } = await standIn((path, n) => {
      if (path === SUBMIT) return task("pending", `t${n}`);
      if (path === "/v1/status/poll/t1") return task("failure");
      return path.startsWith("/v1/status") ? task("success", "t2") : done("Read");
    });
    expect((await parser.parse("a.pdf", file)).text).toBe("Read");
  });

  it("gets the file again when it has forgotten the task", async () => {
    const { parser } = await standIn((path, n) => {
      if (path === SUBMIT) return task("pending", `t${n}`);
      if (path === "/v1/status/poll/t1")
        return { status: 404, body: { detail: "Task not found." } };
      return path.startsWith("/v1/status") ? task("success", "t2") : done("Read");
    });
    expect((await parser.parse("a.pdf", file)).text).toBe("Read");
  });

  it("is given up on, so one file cannot bring down every worker for ever", async () => {
    const { parser, asked } = await standIn((path) =>
      path === SUBMIT ? task("pending") : task("failure"),
    );
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({ code: "unavailable" });
    expect(asked.filter((a) => a.path === SUBMIT)).toHaveLength(3);
  });

  it("that cannot be reached is not the fault of the file", async () => {
    const parser = docParser({ url: "http://127.0.0.1:9", timeoutMs: 700 });
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({ code: "unavailable" });
    expect(await parser.ready()).toBe(false);
  });

  it("says so at once when the key is wrong", async () => {
    const { parser, asked } = await standIn(() => ({ status: 401, body: { detail: "no" } }));
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({
      code: "refused",
      message: "The document parser does not accept the key.",
    });
    expect(asked).toHaveLength(1);
  });

  it("says so when something else answers there", async () => {
    const { parser } = await standIn(() => ({ body: { hello: "world" } }));
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({ code: "refused" });
  });
});

describe.concurrent("many files", () => {
  it("are sent a few at a time", async () => {
    let now = 0;
    let most = 0;
    let threeAreHere = () => {};
    const three = new Promise<void>((resolve) => {
      threeAreHere = resolve;
    });
    const { parser } = await standIn(
      async (path) => {
        if (path === SUBMIT) most = Math.max(most, ++now);
        if (now === 3) threeAreHere();
        // Nobody is finished before three are there. A fourth would be there by then too.
        await three;
        if (path.startsWith("/v1/result")) now--;
        return works("x")(path, 2);
      },
      { atOnce: 3 },
    );
    await Promise.all(Array.from({ length: 12 }, (_, i) => parser.parse(`${i}.pdf`, file)));
    expect(most).toBe(3);
  });

  it("can be called off at any time, and the caller gets its own reason", async () => {
    const { parser } = await standIn(
      (path) => (path === SUBMIT ? task("pending") : task("started")),
      { atOnce: 1 },
    );
    const stop = new AbortController();
    const all = Promise.allSettled([
      parser.parse("1.pdf", file, stop.signal),
      parser.parse("2.pdf", file, stop.signal),
    ]);
    setTimeout(() => stop.abort(new Error("The person left.")), 50);
    for (const end of await all)
      expect(end).toMatchObject({ status: "rejected", reason: { message: "The person left." } });
    await expect(parser.parse("3.pdf", file, stop.signal)).rejects.toThrow("The person left.");
  });
});

it.concurrent("knows what it reads by the ending", async () => {
  const parser = docParser({ url: "http://localhost:5001" });
  const read =
    "pdf png jpg jpeg tif tiff bmp webp docx pptx xlsx odt ods odp epub pages key numbers";
  for (const ending of read.split(" "))
    expect([
      ending,
      parser.reads(`a.b.${ending}`),
      parser.reads(`A.${ending.toUpperCase()}`),
    ]).toEqual([ending, true, true]);
  // The service would need LibreOffice for the old Office formats, and has none: a healthy file would count as broken.
  for (const name of [
    "a.doc",
    "a.ppt",
    "a.xls",
    "a.rtf",
    "a.txt",
    "b.zip",
    "c",
    "pdf",
    "a.pdf.exe",
    "a.constructor",
    "a.pdf ",
    "",
  ])
    expect([name, parser.reads(name)]).toEqual([name, false]);
});

it.concurrent("is ready when the service says so, and only then", async () => {
  const { parser, asked } = await standIn((_, n) => ({ status: n === 1 ? 200 : 503, body: "" }));
  expect([await parser.ready(), await parser.ready()]).toEqual([true, false]);
  expect(asked.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "GET /ready",
    "GET /ready",
  ]);
});

it.concurrent("refuses every limit out of bounds at the start", async () => {
  const least = { atOnce: 1, maxWaiting: 0, maxBytes: 1, timeoutMs: 1 };
  expect(() => docParser({ url: "http://localhost", ...least })).not.toThrow();
  for (const [limit, lowest] of Object.entries(least))
    for (const wrong of [lowest - 1, Number.NaN, 1.5, Number.POSITIVE_INFINITY])
      expect(() => docParser({ url: "http://localhost", [limit]: wrong })).toThrow(/limit/);
  // A longer time than this would be over at once.
  expect(() => docParser({ url: "http://localhost", timeoutMs: 2 ** 31 })).toThrow(/limit/);
});

it.concurrent("sends a file as large as allowed, and never a larger one", async () => {
  const { parser, asked } = await standIn(works("Read"), { maxBytes: file.length });
  await expect(parser.parse("a.pdf", new Uint8Array(file.length + 1))).rejects.toMatchObject({
    code: "unreadable",
  });
  expect(asked).toEqual([]);
  expect((await parser.parse("a.pdf", file)).text).toBe("Read");
});

describe.concurrent("settings that can never work", () => {
  it.for([
    ["no address", { url: "localhost:5001" }],
    ["an address without a host", { url: "http://" }],
    ["a space in the address", { url: "http://my service" }],
    ["a password in the address, which fetch does not take", { url: "http://me:secret@host" }],
    ["a question in the address", { url: "http://host/?key=1" }],
    ["a key that is no header", { url: "http://host", key: "key\nother: 1" }],
    ["a key with other letters", { url: "http://host", key: "ключ" }],
  ] as const)("are refused at the start, and not for an hour: %s", ([, options]) => {
    expect(() => docParser(options)).toThrow(
      expect.objectContaining({ code: "refused" }) as DocParserError,
    );
  });

  it("do not send the key to another address", async () => {
    const other = await standIn(() => ({ body: "ok" }));
    const { parser, asked } = await standIn(() => ({
      status: 307,
      body: "",
      headers: { location: `${other.url}/` },
    }));
    await expect(parser.parse("a.pdf", file)).rejects.toMatchObject({ code: "refused" });
    expect(await parser.ready()).toBe(false);
    expect(asked).toHaveLength(2);
    expect(other.asked).toEqual([]);
  });
});

it.concurrent("takes bytes that are shared with another thread", async () => {
  const { parser, asked } = await standIn(works("Read"), { timeoutMs: 2000 });
  const shared = new Uint8Array(new SharedArrayBuffer(file.length));
  shared.set(file);
  expect((await parser.parse("a.pdf", shared)).text).toBe("Read");
  expect(asked[0]?.body).toContain("%PDF-1.7");
});

it.concurrent("does not take in more text than fits, however small the file was", async () => {
  let sent = 0;
  const parser = docParser({
    url: "http://service",
    fetch: async (input) => {
      if (!String(input).includes("/result/")) return Response.json(task("success").body);
      const chunk = new Uint8Array(1 << 20).fill(97);
      return new Response(
        new ReadableStream({
          pull(c) {
            sent += chunk.length;
            // Without a limit in the client this ends too, so that the test fails and not the computer.
            if (sent > 400 << 20) c.close();
            else c.enqueue(chunk);
          },
        }),
      );
    },
  });
  await expect(parser.parse("small.xlsx", file)).rejects.toMatchObject({ code: "unreadable" });
  expect(sent).toBeLessThan(210 << 20);
});
