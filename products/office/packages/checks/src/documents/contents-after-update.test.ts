import { expect, it } from 'vitest'
import { contextFrom, did, openedFrom, settling } from './sample-document.ts'
import { startWith } from './two-authors.ts'

const start = startWith([
  { edit: 'insertBlocks', where: 'start', blocks: [{ paragraph: 'Retail', named: 'Heading 1' }] },
  { edit: 'insertContents', where: 'start' },
])

it('W09 keeps the lines of a table of contents from other text after an update that changed nothing [cap:DO-47]', () => {
  const file = openedFrom(start),
    { blocks, inline } = file.reader,
    line = blocks.find((b) => b.kind === 'paragraph' && inline(b.element).text === 'Retail\t?')
  if (line === undefined) throw new Error('There is no line of the table')
  const answer = (actor: string): string => {
    const made = file.request([{ edit: 'splitParagraph', at: line.id, offset: 2 }], contextFrom(actor), settling)
    return 'refusal' in made ? made.refusal.message : 'It was split'
  }
  expect(answer('a')).toMatch(/line of a table of contents/)
  did(file, [{ edit: 'updateContents' }], contextFrom('u'))
  expect(answer('b')).toMatch(/line of a table of contents/)
})
