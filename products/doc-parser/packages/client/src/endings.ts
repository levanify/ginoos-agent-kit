/**
 * What the service reads better than plain code does, and whether the text comes back page by page.
 * - Not doc, ppt, xls and rtf: Docling needs LibreOffice for them, which its image does not have.
 * - No pages for slides: Docling 2.159 puts the marks one slide too late, so that text would be on the wrong page.
 */
export const ENDINGS = {
  pdf: { pages: true },
  png: { pages: false },
  jpg: { pages: false },
  jpeg: { pages: false },
  tif: { pages: true },
  tiff: { pages: true },
  bmp: { pages: false },
  webp: { pages: false },
  docx: { pages: false },
  pptx: { pages: false },
  xlsx: { pages: false },
  odt: { pages: false },
  ods: { pages: false },
  odp: { pages: false },
  epub: { pages: false },
  pages: { pages: false },
  key: { pages: false },
  numbers: { pages: false },
} as const;
export type Ending = keyof typeof ENDINGS;

const isEnding = (word: string): word is Ending => Object.hasOwn(ENDINGS, word);
/** The ending of a name, if it is one of these. */
export function endingOf(name: string): Ending | undefined {
  const word = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return isEnding(word) ? word : undefined;
}

export function hasPages(name: string): boolean {
  const ending = endingOf(name);
  return ending !== undefined && ENDINGS[ending].pages;
}
