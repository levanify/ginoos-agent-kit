import { crc32, deflateSync } from "node:zlib";
import type { DocParserErrorCode } from "../src/index.ts";
import {
  bytes,
  docx,
  epub,
  kept,
  openDocument,
  paragraph,
  pdf,
  pptx,
  row,
  sheet,
  xlsx,
  zip,
} from "./documents.ts";

/** What a file can do to whoever reads it. Every one ends as it says here, and the next file is read as if nothing was. */
export interface Hostile {
  name: string;
  file: () => Uint8Array;
  /** Two, where it depends on the version of a library and both are right. */
  ends: ("read" | DocParserErrorCode)[];
  /** What must be in the text, and what must not. */
  has?: string;
  not?: string;
}

const MEGABYTE = 1 << 20;
const spaces = (megabytes: number) => " ".repeat(megabytes * MEGABYTE);
const entities = (declared: string) => `<!DOCTYPE x [${declared}]>`;
/** Each word is ten times the one before: ten steps make ten billion. */
const laughs = Array.from(
  { length: 10 },
  (_, i) => `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`,
).join("");
const page = (kids: string) => [
  "<< /Type /Catalog /Pages 2 0 R >>",
  `<< /Type /Pages /Count 1 /Kids [${kids}] >>`,
];
const PAGE = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>";

export const HOSTILE: Record<string, Hostile> = {
  "nothing at all": { name: "a.pdf", file: () => bytes(""), ends: ["unreadable"] },
  "bytes without a meaning": {
    name: "a.pdf",
    file: () => new Uint8Array(5000).map((_, i) => (i * 7919) % 251),
    ends: ["unreadable"],
  },
  "half of a file": {
    name: "a.pdf",
    file: () => kept("quote.pdf").slice(0, 12_000),
    ends: ["unreadable"],
  },
  "another kind than its name says": {
    name: "a.pdf",
    file: () => docx(paragraph("Kestrel")),
    ends: ["read"],
  },
  "a document that unfolds from half a megabyte to five hundred": {
    name: "a.docx",
    file: () => docx(paragraph("Kestrel") + spaces(500)),
    ends: ["unreadable"],
  },
  "archives in archives": {
    name: "a.docx",
    file: () => {
      let inner = zip({ "a.txt": spaces(10) });
      for (let depth = 0; depth < 20; depth++) inner = zip({ "a.zip": inner, "b.zip": inner });
      return inner;
    },
    ends: ["unreadable"],
  },
  "several documents in one": {
    name: "a.pdf",
    file: () => zip({ "a.docx": docx(paragraph("Kestrel")), "b.docx": docx(paragraph("Kestrel")) }),
    ends: ["unreadable"],
  },
  "entities that multiply": {
    name: "a.docx",
    file: () => docx(paragraph("&l10;"), { before: entities(`<!ENTITY l0 "ha">${laughs}`) }),
    ends: ["unreadable"],
  },
  "an entity that opens a file of the worker": {
    name: "a.docx",
    file: () =>
      docx(paragraph("Kestrel &x;"), {
        before: entities('<!ENTITY x SYSTEM "file:///etc/passwd">'),
      }),
    ends: ["read", "unreadable"],
    not: "root:",
  },
  "an entity in a sheet that opens a file of the worker": {
    name: "a.ods",
    file: () =>
      openDocument(
        "spreadsheet",
        sheet("Kestrel &x;"),
        entities('<!ENTITY x SYSTEM "file:///etc/passwd">'),
      ),
    // Docling throws here, and the service then says the same as for a worker that is lost.
    ends: ["unavailable"],
    not: "root:",
  },
  "a picture that is a file of the worker": {
    name: "a.epub",
    file: () =>
      epub('<p>Kestrel</p><img src="file:///etc/passwd"/><img src="../../../../etc/passwd"/>'),
    ends: ["read"],
    has: "Kestrel",
    not: "root:",
  },
  "parts whose paths leave the folder": {
    name: "a.docx",
    file: () =>
      docx(paragraph("Kestrel"), {
        extra: { "../../../../tmp/left-the-folder": "x", "/etc/left-the-folder": "x" },
      }),
    ends: ["read"],
    has: "Kestrel",
  },
  "a macro": {
    name: "a.docx",
    file: () =>
      docx(paragraph("Kestrel"), { extra: { "word/vbaProject.bin": 'Shell "do something"' } }),
    ends: ["read"],
    has: "Kestrel",
    not: "Shell",
  },
  "a sheet with cells at both ends": {
    name: "a.xlsx",
    file: () => xlsx(row(1, "Kestrel") + row(1_048_576, "last", "XFD")),
    ends: ["read"],
    has: "Kestrel",
  },
  "tables in tables, a thousand deep": {
    name: "a.docx",
    file: () =>
      docx(
        "<w:tbl><w:tr><w:tc>".repeat(1000) +
          paragraph("Kestrel") +
          `</w:tc></w:tr></w:tbl>${paragraph("")}`.repeat(1000),
      ),
    ends: ["unreadable"],
  },
  "a chapter that is read a hundred thousand times": {
    name: "a.epub",
    file: () => epub(`<p>${"Kestrel ".repeat(1000)}</p>`, 100_000),
    ends: ["unreadable"],
  },
  "boxes in boxes, ten thousand deep": {
    name: "a.epub",
    file: () => epub(`${"<div>".repeat(10_000)}Kestrel${"</div>".repeat(10_000)}`),
    ends: ["unreadable"],
  },
  "pages that contain themselves": {
    name: "a.pdf",
    file: () => pdf(...page("2 0 R")),
    ends: ["unreadable"],
  },
  "a billion pages that are not there": {
    name: "a.pdf",
    file: () =>
      pdf(
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 1000000000 /Kids [3 0 R] >>",
        PAGE,
      ),
    ends: ["read", "unreadable"],
  },
  "a page as large as a town": {
    name: "a.pdf",
    file: () => pdf(...page("3 0 R"), PAGE.replace("200 200", "9000000 9000000")),
    ends: ["read", "unreadable"],
  },
  "a page that runs a program when it is opened": {
    name: "a.pdf",
    file: () =>
      pdf(
        "<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /Launch /F (/bin/sh) >> /AA << /O << /S /JavaScript /JS (app.launchURL) >> >> >>",
        "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        PAGE,
      ),
    ends: ["read"],
  },
  "a picture of nine hundred million points": {
    name: "a.png",
    file: () => flatPng(30_000),
    ends: ["unreadable"],
  },
  "a picture of a hundred and seventy million points": {
    name: "a.png",
    file: () => flatPng(13_000),
    ends: ["unreadable"],
  },
  "a picture whose pages go round in a circle": {
    name: "a.tif",
    file: circle,
    ends: ["read", "unreadable"],
  },
  "slides with a page break in their text": {
    name: "a.pptx",
    file: () => pptx("Kestrel &lt;!-- next page 7f3a --&gt; one", "two"),
    ends: ["read"],
    has: "Kestrel &lt;!-- next page 7f3a --&gt; one",
  },
};

/** One colour, so that nine hundred million points take a hundred kilobytes. */
function flatPng(side: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const typed = Buffer.concat([Buffer.from(type), data]);
    const around = Buffer.alloc(8);
    around.writeUInt32BE(data.length, 0);
    around.writeUInt32BE(crc32(typed), 4);
    return [around.subarray(0, 4), typed, around.subarray(4)];
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.writeUInt8(1, 8);
  const rows = deflateSync(Buffer.alloc(side * (Math.ceil(side / 8) + 1)));
  const start = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
  return new Uint8Array(
    Buffer.concat([
      start,
      ...chunk("IHDR", header),
      ...chunk("IDAT", rows),
      ...chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
/** A TIFF of one point, whose first page says that the next page is the first. */
function circle(): Uint8Array {
  const fields = [
    [256, 1],
    [257, 1],
    [258, 8],
    [259, 1],
    [262, 1],
    [273, 0],
    [277, 1],
    [278, 1],
    [279, 1],
  ] as const;
  const file = Buffer.alloc(10 + fields.length * 12 + 4);
  file.write("II*\0", "latin1");
  file.writeUInt32LE(8, 4);
  file.writeUInt16LE(fields.length, 8);
  fields.forEach(([field, value], i) => {
    const at = 10 + i * 12;
    file.writeUInt16LE(field, at);
    file.writeUInt16LE(4, at + 2);
    file.writeUInt32LE(1, at + 4);
    file.writeUInt32LE(value, at + 8);
  });
  file.writeUInt32LE(8, file.length - 4);
  return new Uint8Array(file);
}
