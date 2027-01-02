import { expect, it } from 'vitest'
import { printOfContent } from '../store/together/transaction.ts'
import { printOfRequest } from './passwords.ts'

it('tells requests with different passwords apart, and keeps nothing that is quick to guess from', () => {
  const asks = (password: string) => ({
    name: 'edit',
    wish: { id: 'a_1', edits: [{ edit: 'protectSheet', sheet: 'Sheet1', on: true, password }] },
  })
  const [first, again, other] = ['harbour', 'harbour', 'Harbour'].map((password) => printOfRequest(asks(password)))
  expect(again).toBe(first)
  expect(other).not.toBe(first)
  expect(first).not.toBe(printOfContent(asks('harbour')))
})
it('gives a request without a password the same print as earlier versions did', () => {
  const asked = { name: 'edit', wish: { id: 'a_1', edits: [{ edit: 'deleteLine', at: 'L1' }] } }
  expect(printOfRequest(asked)).toBe(printOfContent(asked))
})
