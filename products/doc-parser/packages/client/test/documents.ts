import { readFileSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";

/** A small file of every kind that the parser reads, made here or kept in `files/`. */
export const kept = (name: string) =>
  new Uint8Array(readFileSync(new URL(`files/${name}`, import.meta.url)));
export const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));

export function zip(members: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(members)) {
    const content = Buffer.from(data as Uint8Array);
    // Whoever opens an EPUB or an OpenDocument file knows it by this member, which is not packed.
    const plain = name === "mimetype";
    const packed = plain ? content : deflateRawSync(content);
    const path = Buffer.from(name);
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(plain ? 0 : 8, 4);
    about.writeUInt32LE(crc32(content), 10);
    about.writeUInt32LE(packed.length, 14);
    about.writeUInt32LE(content.length, 18);
    about.writeUInt16LE(path.length, 22);
    locals.push(Buffer.from("PK\x03\x04", "latin1"), about, path, packed);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    directory.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), about, place, path);
    offset += 30 + path.length + packed.length;
  }
  const listed = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(Object.keys(members).length, 4);
  end.writeUInt16LE(Object.keys(members).length, 6);
  end.writeUInt32LE(listed.length, 8);
  end.writeUInt32LE(offset, 12);
  return new Uint8Array(
    Buffer.concat([...locals, listed, Buffer.from("PK\x05\x06", "latin1"), end]),
  );
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MAIN = "application/vnd.openxmlformats-officedocument";
/** An Office file: its parts with their types, and what each part refers to. */
function office(
  main: string,
  parts: Record<string, { type: string; xml: string; to?: string[] }>,
  extra: Record<string, string | Uint8Array> = {},
): Uint8Array {
  const links = (targets: string[]) =>
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets
      .map((target, i) => {
        const kind = /(officeDocument|slideMaster|slideLayout|slide|theme|worksheet)/.exec(
          target,
        )?.[1];
        return `<Relationship Id="rId${i + 1}" Type="${OFFICE}/${target === main ? "officeDocument" : kind}" Target="/${target}"/>`;
      })
      .join("")}</Relationships>`;
  const types = Object.entries(parts)
    .map(([name, { type }]) => `<Override PartName="/${name}" ContentType="${MAIN}.${type}+xml"/>`)
    .join("");
  const members: Record<string, string | Uint8Array> = {
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>${types}</Types>`,
    "_rels/.rels": links([main]),
  };
  for (const [name, { xml, to }] of Object.entries(parts)) {
    members[name] = xml.startsWith("<?xml") ? xml : XML + xml;
    if (to) members[name.replace(/([^/]+)$/, "_rels/$1.rels")] = links(to);
  }
  return zip({ ...members, ...extra });
}

export const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
/** `before` goes in front of the document element, where a file declares entities. */
export const docx = (
  body: string,
  {
    before = "",
    extra = {},
  }: { before?: string; extra?: Record<string, string | Uint8Array> } = {},
) =>
  office(
    "word/document.xml",
    {
      "word/document.xml": {
        type: "wordprocessingml.document.main",
        xml: `${XML}${before}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}"><w:body>${body}</w:body></w:document>`,
      },
    },
    extra,
  );

export const row = (n: number, cell: string, column = "A") =>
  `<row r="${n}"><c r="${column}${n}" t="inlineStr"><is><t>${cell}</t></is></c></row>`;
const SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const xlsx = (rows: string) =>
  office("xl/workbook.xml", {
    "xl/workbook.xml": {
      type: "spreadsheetml.sheet.main",
      xml: `<workbook xmlns="${SHEET}" xmlns:r="${OFFICE}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      to: ["xl/worksheets/sheet1.xml"],
    },
    "xl/worksheets/sheet1.xml": {
      type: "spreadsheetml.worksheet",
      xml: `<worksheet xmlns="${SHEET}"><sheetData>${rows}</sheetData></worksheet>`,
    },
  });

const SPACES = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}"`;
const tree = (shapes: string) =>
  `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;
export const pptx = (...slides: string[]) => {
  const names = slides.map((_, i) => `ppt/slides/slide${i + 1}.xml`);
  return office("ppt/presentation.xml", {
    "ppt/presentation.xml": {
      type: "presentationml.presentation.main",
      xml: `<p:presentation ${SPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId${names.length + 1}"/></p:sldMasterIdLst><p:sldIdLst>${names.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
      to: [...names, "ppt/slideMasters/slideMaster1.xml"],
    },
    ...Object.fromEntries(
      slides.map((text, i) => [
        names[i],
        {
          type: "presentationml.slide",
          xml: `<p:sld ${SPACES}>${tree(`<p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4000000" cy="900000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`)}</p:sld>`,
          to: ["ppt/slideLayouts/slideLayout1.xml"],
        },
      ]),
    ),
    "ppt/slideLayouts/slideLayout1.xml": {
      type: "presentationml.slideLayout",
      xml: `<p:sldLayout ${SPACES}>${tree("")}</p:sldLayout>`,
      to: ["ppt/slideMasters/slideMaster1.xml"],
    },
    "ppt/slideMasters/slideMaster1.xml": {
      type: "presentationml.slideMaster",
      xml: `<p:sldMaster ${SPACES}>${tree("")}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
      to: ["ppt/slideLayouts/slideLayout1.xml"],
    },
  });
};

export const sheet = (cell: string) =>
  `<table:table table:name="One"><table:table-row><table:table-cell office:value-type="string"><text:p>${cell}</text:p></table:table-cell></table:table-row></table:table>`;
/** A file of LibreOffice: `body` is what is inside its text, sheets or slides. */
export function openDocument(
  kind: "text" | "spreadsheet" | "presentation",
  body: string,
  before = "",
) {
  const type = `application/vnd.oasis.opendocument.${kind}`;
  const space = "urn:oasis:names:tc:opendocument:xmlns";
  return zip({
    mimetype: type,
    "META-INF/manifest.xml": `${XML}<manifest:manifest xmlns:manifest="${space}:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="${type}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
    "content.xml": `${XML}${before}<office:document-content xmlns:office="${space}:office:1.0" xmlns:text="${space}:text:1.0" xmlns:table="${space}:table:1.0" xmlns:draw="${space}:drawing:1.0" office:version="1.3"><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`,
  });
}

/** `spine` names the chapters in the order in which they are read. */
export const epub = (chapter: string, spine = 1) =>
  zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `${XML}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "book.opf": `${XML}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">1</dc:identifier><dc:title>Book</dc:title><dc:language>en</dc:language></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine>${'<itemref idref="one"/>'.repeat(spine)}</spine></package>`,
    "one.xhtml": `${XML}<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body>${chapter}</body></html>`,
  });

/** A PDF of these objects, the first of which is its catalog. */
export function pdf(...objects: string[]): Uint8Array {
  let text = "%PDF-1.7\n";
  const places = objects.map((object, i) => {
    const place = text.length;
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(place).padStart(10, "0")} 00000 n \n`;
  });
  return bytes(
    `${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`,
  );
}
