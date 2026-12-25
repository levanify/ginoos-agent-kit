import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docParser } from "../src/index.ts";

/** Against a real service: `DOC_PARSER_URL=http://localhost:5001 DOC_PARSER_KEY=… pnpm test`. */
const url = process.env.DOC_PARSER_URL;
const file = (name: string) =>
  new Uint8Array(readFileSync(new URL(`files/${name}`, import.meta.url)));

describe.skipIf(!url)("a real service", { timeout: 600_000 }, () => {
  const parser = docParser({ url: url ?? "http://unused", key: process.env.DOC_PARSER_KEY });

  it("is up", async () => expect(await parser.ready()).toBe(true));

  it("reads a table, page by page", async () => {
    const r = await parser.parse("quote.pdf", file("quote.pdf"));
    expect(r.text).toMatch(/\| Robot arm 3 +\| 9 +\| S\$3,750 +\|/);
    expect(r.pages).toHaveLength(2);
    expect(r.pages?.[1]).toContain("Mei Tan");
  });

  it("reads a picture of text", async () => {
    const r = await parser.parse("scan.png", file("scan.png"));
    expect(r.text).toContain("Kestrel Robotics");
    expect(r.text).toContain("31 March 2027");
  });

  it("says which files are broken", async () => {
    const half = file("quote.pdf").slice(0, 12_000);
    await expect(parser.parse("half.pdf", half)).rejects.toMatchObject({ code: "unreadable" });
  });

  it("takes many at a time", async () => {
    const all = await Promise.all(
      Array.from({ length: 6 }, (_, i) => parser.parse(`${i}.pdf`, file("quote.pdf"))),
    );
    expect(new Set(all.map((r) => r.text)).size).toBe(1);
  });

  it("does not let in whoever has no key", async () => {
    const stranger = docParser({ url: url ?? "http://unused", key: "wrong" });
    await expect(stranger.parse("a.pdf", file("quote.pdf"))).rejects.toMatchObject({
      code: "refused",
    });
  });
});
