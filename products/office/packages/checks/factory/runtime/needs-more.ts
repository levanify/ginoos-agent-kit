import { InvalidRun } from './junit.ts'

const publicFiles = 'the public Office files in reference/'
export const needsMore: Readonly<
  Record<
    string,
    'the sandbox of macOS' | 'LibreOffice for Mac' | 'a browser that writes AAC sound' | typeof publicFiles
  >
> = {
  'packages/checks/src/beside-chat/camera-narration.test.ts': 'a browser that writes AAC sound',
  'packages/checks/src/beside-chat/deck-movie.test.ts': 'a browser that writes AAC sound',
  'packages/checks/src/charts/office-cache-undo.test.ts': publicFiles,
  'packages/checks/src/charts/office-chains.test.ts': publicFiles,
  'packages/checks/src/decks/old-powerpoint.test.ts': publicFiles,
  'packages/checks/src/decks/public-decks.test.ts': publicFiles,
  'packages/checks/src/engines/page-score.test.ts': 'LibreOffice for Mac',
  'packages/checks/src/engines/pivot-values.test.ts': publicFiles,
  'packages/checks/src/engines/public-workbooks.test.ts': publicFiles,
  'packages/checks/src/search/invented-files.test.ts': 'the sandbox of macOS',
}

export const runnable = (
  files: readonly string[],
  place: string | undefined,
  hasPublicFiles: boolean,
): readonly string[] => {
  if (place !== undefined && place !== 'github') throw new InvalidRun(`Choose --on=github, not ${place}`)
  return files.filter((file) => {
    const needs = needsMore[file]
    return needs === undefined || (needs === publicFiles ? hasPublicFiles : place === undefined)
  })
}

const readsPages: ReadonlySet<string> = new Set([
  'packages/checks/src/beside-chat/document-pages-download.test.ts',
  'packages/checks/src/beside-chat/print-review-panel.test.ts',
  'packages/checks/src/documents/pdf-destinations.test.ts',
  'packages/checks/src/documents/printed-pages.test.ts',
  'packages/checks/src/engines/page-score.test.ts',
  'packages/checks/src/engines/print-review.test.ts',
  'packages/checks/src/server/page-selection-clients.test.ts',
  'packages/checks/src/server/print-while-editing.test.ts',
  'packages/checks/src/server/printed-date.test.ts',
])
export const needsPoppler = (file: string): boolean => readsPages.has(file)
export const needsPublicFiles = (file: string): boolean => needsMore[file] === publicFiles
