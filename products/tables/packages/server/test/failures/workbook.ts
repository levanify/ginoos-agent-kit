/** The smallest Excel file there is, made at once: what an action is sent cannot wait for anything. */
import { crc32 } from "node:zlib";

const head = '<?xml version="1.0" encoding="UTF-8"?>',
  main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  packed = "http://schemas.openxmlformats.org/package/2006/relationships";
/** Numbers of two and of four bytes, as a zip file has them. */
const numbers = (...all: readonly (readonly [bytes: 2 | 4, value: number])[]) =>
  Buffer.concat(
    all.map(([bytes, value]) => {
      const one = Buffer.alloc(bytes);
      one.writeUIntLE(value, 0, bytes);
      return one;
    }),
  );
/** A zip file that leaves everything as it is. */
function zip(files: readonly (readonly [name: string, text: string])[]): Buffer {
  const parts: Buffer[] = [],
    list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const body = Buffer.from(text),
      about = numbers(
        ...([
          [2, 20],
          [2, 0],
          [2, 0],
          [4, 0],
          [4, crc32(body)],
        ] as const),
        ...([
          [4, body.length],
          [4, body.length],
          [2, name.length],
          [2, 0],
        ] as const),
      ),
      part = Buffer.concat([numbers([4, 0x04034b50]), about, Buffer.from(name), body]);
    list.push(
      numbers([4, 0x02014b50], [2, 20]),
      about,
      numbers([2, 0], [2, 0], [2, 0], [4, 0], [4, at]),
      Buffer.from(name),
    );
    parts.push(part);
    at += part.length;
  }
  const end = Buffer.concat(list),
    many = files.length;
  return Buffer.concat([
    ...parts,
    end,
    numbers(
      [4, 0x06054b50],
      [2, 0],
      [2, 0],
      [2, many],
      [2, many],
      [4, end.length],
      [4, at],
      [2, 0],
    ),
  ]);
}
/** One sheet with this name, and one cup in it, in base64. */
export const workbook = (sheet: string): string =>
  zip([
    [
      "xl/workbook.xml",
      `${head}<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="${sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `${head}<Relationships xmlns="${packed}"><Relationship Id="rId1" Type="${office}/worksheet" Target="sheet.xml"/></Relationships>`,
    ],
    [
      "xl/sheet.xml",
      `${head}<worksheet xmlns="${main}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Cup</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Blue</t></is></c></row></sheetData></worksheet>`,
    ],
  ]).toString("base64");
