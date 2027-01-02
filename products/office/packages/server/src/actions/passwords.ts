import { scryptSync } from 'node:crypto'
import { refuse, type Refusal } from '@office/core'
import { printOf, printOfContent } from '../store/together/transaction.ts'

const fieldsOf = (asked: unknown): readonly (readonly [string, unknown])[] =>
  typeof asked === 'object' && asked !== null ? Object.entries(asked) : []
const passwordsIn = (asked: unknown): readonly string[] =>
  fieldsOf(asked).flatMap(([name, value]) =>
    name === 'password' && typeof value === 'string' ? [value] : passwordsIn(value),
  )
function without(asked: unknown): unknown {
  if (Array.isArray(asked)) return asked.map(without)
  if (typeof asked !== 'object' || asked === null) return asked
  return Object.fromEntries(
    fieldsOf(asked).map(([name, value]) => [
      name,
      name === 'password' && typeof value === 'string' ? true : without(value),
    ]),
  )
}
export function printOfRequest(asked: unknown): string {
  const passwords = passwordsIn(asked),
    print = printOfContent(without(asked))
  return passwords.length === 0
    ? print
    : printOf(`${print} ${scryptSync(JSON.stringify(passwords), print, 32).toString('hex')}`)
}
export const mayWait = (asked: unknown): Refusal | undefined =>
  passwordsIn(asked).length === 0
    ? undefined
    : refuse(
        'not_allowed',
        'This has to wait until a person agrees, and we keep no password for that long. Send the other edits without the one that has the password, and that one alone afterwards. If it has to wait even then, a person can do it in the editor',
      )
