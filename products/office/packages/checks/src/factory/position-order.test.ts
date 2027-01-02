import { expect, it } from 'vitest'
import { commands } from '../engines/commands.ts'

it('D08 keeps the published position refusals as they were first registered [cap:CMD-DECK-SET-POSITION]', () => {
  const position = commands().find((command) => command.id === 'CMD-DECK-SET-POSITION')
  expect(position?.refuses).toEqual(['deleted', 'not_allowed', 'unsupported'])
})
