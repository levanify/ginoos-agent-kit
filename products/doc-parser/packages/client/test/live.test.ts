import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Ending } from "../src/endings.ts";
import { type DocParserError, docParser } from "../src/index.ts";
import {
  bytes,
  docx,
  epub,
  kept,
  openDocument,
  paragraph,
  pptx,
  row,
  sheet,
  xlsx,
} from "./documents.ts";
import { HOSTILE } from "./hostile.ts";
import { runs } from "./stand-in.ts";

/** Against a real service: `DOC_PARSER_URL=http://localhost:5001 DOC_PARSER_KEY=… pnpm test:service`. */
const url = process.env.DOC_PARSER_URL;
const service = { url: url ?? "http://unused", key: process.env.DOC_PARSER_KEY };

/** One file for each ending that the client says it reads, and something that is in it. */
const slide = (text: string) =>
  `<draw:page draw:name="${text}"><draw:frame><draw:text-box><text:p>${text}</text:p></draw:text-box></draw:frame></draw:page>`;
const SCAN = "31 March 2027";
const EXAMPLES: Record<Ending, { file: () => Uint8Array; says: string; pages?: number }> = {
  pdf: { file: () => kept("quote.pdf"), says: "Mei Tan", pages: 2 },
  png: { file: () => kept("scan.png"), says: SCAN },
  jpg: { file: () => kept("scan.jpg"), says: SCAN },
  jpeg: { file: () => kept("scan.jpg"), says: SCAN },
  tif: { file: () => kept("scan.tif"), says: SCAN, pages: 1 },
  tiff: { file: () => kept("scan.tif"), says: SCAN, pages: 1 },
  bmp: { file: () => kept("scan.bmp"), says: SCAN },
  webp: { file: () => kept("scan.webp"), says: SCAN },
  docx: { file: () => docx(paragraph("Kestrel 4711")), says: "Kestrel 4711" },
  pptx: { file: () => pptx("Kestrel 4711", "Second"), says: "Kestrel 4711" },
  xlsx: { file: () => xlsx(row(1, "Kestrel 4711") + row(2, "Second")), says: "Kestrel 4711" },
  odt: {
    file: () => openDocument("text", "<text:p>Kestrel 4711</text:p>"),
    says: "Kestrel 4711",
  },
  ods: { file: () => openDocument("spreadsheet", sheet("Kestrel 4711")), says: "Kestrel 4711" },
  odp: {
    file: () => openDocument("presentation", slide("Kestrel 4711") + slide("Second")),
    says: "Kestrel 4711",
  },
  epub: { file: () => epub("<p>Kestrel 4711</p>"), says: "Kestrel 4711" },
  pages: { file: () => kept("sample.pages"), says: "A text box with text." },
  key: { file: () => kept("sample.key"), says: "Test running" },
  numbers: { file: () => kept("sample.numbers"), says: "Table 1" },
};

/** Files that are damaged where it matters: a ZIP hides most damage behind a wrong checksum, so its parts are damaged. */
const DAMAGED: Record<string, (damage: (text: string) => string) => Uint8Array> = {
  "a.docx": (damage) => docx(damage(paragraph("Kestrel") + paragraph("4711"))),
  "a.xlsx": (damage) => xlsx(damage(row(1, "Kestrel") + row(2, "4711"))),
  "a.odt": (damage) =>
    openDocument("text", damage("<text:p>Kestrel</text:p><text:p>4711</text:p>")),
  "a.epub": (damage) => epub(damage("<h1>Kestrel</h1><table><tr><td>4711</td></tr></table>")),
  "a.pdf": (damage) => bytes(damage(Buffer.from(kept("quote.pdf")).toString("latin1"))),
  "a.png": (damage) => bytes(damage(Buffer.from(kept("scan.png")).toString("latin1"))),
};
/** Takes away, repeats or puts something in, at a place from 0 to 1. */
const cuts = fc.array(
  fc.record({
    at: fc.double({ min: 0, max: 1, noNaN: true }),
    length: fc.nat(40),
    times: fc.constantFrom(0, 0, 2, 500),
    put: fc.oneof(
      fc.string({ maxLength: 8 }),
      fc.constantFrom("<", ">", "&", "\0", "{", "}", "-1", "99999999999"),
    ),
  }),
  { minLength: 1, maxLength: 4 },
);

const damageOf =
  (all: { at: number; length: number; times: number; put: string }[]) => (whole: string) =>
    all.reduce((text, { at, length, times, put }) => {
      const from = Math.floor(at * text.length);
      const part = text.slice(from, from + length);
      return text.slice(0, from) + part.repeat(times) + put + text.slice(from + length);
    }, whole);

/** What takes longer than this hangs. */
const TOO_LONG = 200_000;
const LONG = process.env.RUNS ? 4_800_000 : 300_000;

describe.skipIf(!url)("a real service", { timeout: 300_000 }, () => {
  const parser = docParser({ ...service, timeoutMs: TOO_LONG });

  it("is up", async () => expect(await parser.ready()).toBe(true));

  it("does not let in whoever has no key", async () => {
    const stranger = docParser({ ...service, key: "wrong" });
    await expect(stranger.parse("a.pdf", kept("quote.pdf"))).rejects.toMatchObject({
      code: "refused",
    });
  });

  it.concurrent.each(Object.entries(EXAMPLES))(
    "reads .%s",
    async (ending, { file, says, pages }) => {
      const read = await parser.parse(`a.${ending}`, file());
      expect(read.text).toContain(says);
      expect(read.pages?.length).toBe(pages);
      expect(read.missing).toBeNull();
    },
  );

  it.concurrent("reads a table, page by page", async () => {
    const { text, pages } = await parser.parse("quote.pdf", kept("quote.pdf"));
    expect(text).toMatch(/\| Robot arm 3 +\| 9 +\| S\$3,750 +\|/);
    expect(pages?.[1]).toContain("Mei Tan");
  });

  it.concurrent("takes many at a time, and gives each its own text", async () => {
    const all = await Promise.all(
      Array.from({ length: 12 }, (_, i) => parser.parse("a.docx", docx(paragraph(`Number ${i}`)))),
    );
    expect(all.map((r) => r.text)).toEqual(all.map((_, i) => `Number ${i}`));
  });

  it.concurrent.each(Object.entries(HOSTILE))("survives %s", async (_, hostile) => {
    const end = await parser.parse(hostile.name, hostile.file()).then(
      ({ text }) => ({ ends: "read", text }),
      (e: DocParserError) => ({ ends: e.code, text: e.message }),
    );
    expect(hostile.ends).toContain(end.ends);
    expect(end.text).toContain(hostile.has ?? "");
    if (hostile.not) expect(end.text).not.toContain(hostile.not);
  });

  it(
    "ends every damaged file in time without blaming the settings, and reads the next",
    {
      timeout: LONG,
    },
    async () => {
      const four = fc.array(fc.tuple(fc.constantFrom(...Object.entries(DAMAGED)), cuts), {
        minLength: 4,
        maxLength: 4,
      });
      await fc.assert(
        fc.asyncProperty(four, async (files) => {
          const ends = await Promise.all(
            files.map(([[name, make], all]) =>
              parser.parse(name, make(damageOf(all))).then(
                () => "read",
                (e: DocParserError) => (e.message.includes("in time") ? "too late" : e.code),
              ),
            ),
          );
          expect(ends).not.toContain("refused");
          expect(ends).not.toContain("too late");
        }),
        // The same files on every pull request, so that it fails for what changed there. At night they are new.
        { ...runs(10), endOnFailure: true, ...(process.env.RUNS ? {} : { seed: 1 }) },
      );
      expect((await parser.parse("a.docx", docx(paragraph("Kestrel 4711")))).text).toBe(
        "Kestrel 4711",
      );
    },
  );
});
