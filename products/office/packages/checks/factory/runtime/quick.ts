import type { Seconds } from './shares.ts'

const longestInQuick = 5,
  checks = (...folders: readonly string[]): readonly string[] =>
    folders.map((folder) => `packages/checks/src/${folder}/`),
  inChat = (...words: readonly string[]): readonly string[] =>
    words.map((word) => `packages/checks/src/beside-chat/${word}`),
  served = (...words: readonly string[]): readonly string[] => words.map((word) => `packages/checks/src/server/${word}`)

const guides = [...checks('factory'), ...inChat('guide-'), ...served('guide-', 'packed-installs.test.ts')]
const doors = ['packages/checks/src/access/doors.test.ts', 'packages/checks/src/server/every-tool.test.ts']
const server = ['packages/server/', 'app/', ...checks('server', 'access', 'served', 'search', 'contracts'), ...doors]

export const always: readonly string[] = [
  ...served(
    'save-and-read.test.ts',
    'first-addresses.test.ts',
    'same-over-both-doors.test.ts',
    'three-file-review.test.ts',
    'exchange-while-editing.test.ts',
    'print-while-editing.test.ts',
    'pdf-tools.test.ts',
    'preview-kinds.test.ts',
  ),
  ...inChat('three-kinds.test.ts', 'preview-saved.test.ts'),
]

export const areas: Readonly<Record<string, readonly string[]>> = {
  'packages/doc/': [
    'packages/doc/',
    ...checks('documents', 'doc-editor', 'charts', 'engines', 'contracts'),
    ...inChat('document', 'word'),
    ...served('document', 'word'),
  ],
  'packages/sheet/': [
    'packages/sheet/',
    'packages/office-addins/',
    ...checks('sheet-editor', 'charts', 'engines', 'contracts'),
    ...inChat('cell', 'formula', 'pivot', 'range', 'sheet', 'workbook', 'worksheet'),
    ...served('linked', 'pivot', 'range', 'sheet', 'workbook', 'worksheet'),
  ],
  'packages/deck/': [
    'packages/deck/',
    'packages/office-addins/',
    ...checks('decks', 'charts', 'engines', 'contracts'),
    ...inChat('deck', 'morph', 'section', 'slide', 'timeline'),
    ...served('deck', 'morph', 'old-deck', 'slide'),
  ],
  'packages/draw/': [
    'packages/draw/',
    'packages/deck/',
    'packages/doc/',
    'packages/pdf/',
    'packages/sheet/',
    ...checks('charts', 'decks', 'documents', 'engines', 'contracts'),
  ],
  'packages/pdf/': [
    'packages/pdf/',
    ...checks('contracts'),
    ...inChat('pdf', 'print'),
    ...served('bates', 'form', 'pdf', 'signed'),
  ],
  'packages/react/': ['packages/react/', ...checks('beside-chat', 'contracts')],
  'packages/office-addins/': ['packages/office-addins/', ...checks('contracts')],
  'packages/server/': server,
  'app/': server,
  'plugin/': server,
  'packages/checks/contract/': checks('contracts'),
  'packages/checks/factory/customer/': guides,
  'packages/checks/factory/native': checks('factory', 'charts', 'engines'),
  'packages/checks/factory/runtime/seconds.json': checks('factory'),
  'packages/checks/lint/': checks('factory'),
  'packages/checks/run/': checks('factory'),
  'packages/checks/src/beside-chat/': checks('beside-chat'),
  'packages/checks/src/contracts/': checks('contracts', 'server'),
  'packages/checks/src/doc-editor/': checks('doc-editor'),
  'packages/checks/src/factory/': checks('factory'),
  'packages/checks/src/search/': checks('search'),
  'packages/checks/src/served/': checks('served'),
  'packages/checks/src/sheet-editor/': checks('sheet-editor', 'doc-editor'),
  'packages/checks/src/speed/': [],
  'docs/': guides,
  'experiments/': [],
  'standard.json': checks('factory'),
  '.github/': checks('factory'),
  '../../.github/': checks('factory'),
  '../../scripts/': checks('factory'),
  '../../packages/': server,
  '../../pnpm-lock.yaml': server,
  '../../apps/': [],
  '../../docs/': [],
  '../../products/': [],
  '../../src/': [],
  '../../tests/': [],
}

const isTest = (path: string): boolean => /\.test\.tsx?$/.test(path)
const isGuide = (path: string): boolean => path.endsWith('.md') && !path.startsWith('plugin/')
function rowOf(path: string): readonly string[] | undefined {
  if (isGuide(path)) return guides
  const [longest] = Object.keys(areas)
    .filter((place) => path.startsWith(place))
    .sort((a, b) => b.length - a.length)
  return longest === undefined ? undefined : areas[longest]
}

export function quickOf(files: readonly string[], seconds: Seconds, changed: ReadonlySet<string>): readonly string[] {
  const code = [...changed].filter((path) => !isTest(path) && !files.includes(path)),
    rows = code.map(rowOf),
    isEvery = changed.size === 0 || rows.includes(undefined),
    places = isEvery ? ['', ...doors] : rows.flatMap((row) => row ?? [])
  return files.filter(
    (file) =>
      changed.has(file) ||
      always.includes(file) ||
      places.includes(file) ||
      ((seconds[file] ?? 0) <= longestInQuick && places.some((place) => file.startsWith(place))),
  )
}
