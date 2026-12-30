/** What the service reads better than plain code does, and whether the text comes back page by page. */
export const ENDINGS = {
  pdf: { pages: true },
  png: { pages: false },
  jpg: { pages: false },
  jpeg: { pages: false },
  tif: { pages: true },
  tiff: { pages: true },
  bmp: { pages: false },
  webp: { pages: false },
  doc: { pages: false },
  docx: { pages: false },
  ppt: { pages: true },
  pptx: { pages: true },
  xls: { pages: false },
  xlsx: { pages: false },
  odt: { pages: false },
  ods: { pages: false },
  odp: { pages: true },
  rtf: { pages: false },
  epub: { pages: false },
  pages: { pages: false },
  key: { pages: true },
  numbers: { pages: false },
} as const;
export type Ending = keyof typeof ENDINGS;

const isEnding = (word: string): word is Ending => Object.hasOwn(ENDINGS, word);
/** The ending of a name, if it is one of these. */
export function endingOf(name: string): Ending | undefined {
  const word = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return isEnding(word) ? word : undefined;
}
