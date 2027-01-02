import { deck } from '@office/deck'
import { doc } from '@office/doc'
import { pdf } from '@office/pdf'
import { sheet } from '@office/sheet'

const inCapitals = (name: string): string => name.replaceAll(/([a-z])([A-Z])/g, '$1-$2').toUpperCase()
export const commands = () =>
  [sheet, doc, deck, pdf].flatMap((type) =>
    type.edits.map(({ name, says, refuses }) => ({
      id: 'CMD-' + type.name.toUpperCase() + '-' + inCapitals(name),
      purpose: says,
      refuses,
    })),
  )
