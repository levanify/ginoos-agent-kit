import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'

const formulas = ['=BITAND(A1,2)', '=BITOR(A1,2)', '=BITXOR(A1,2)', '=BITLSHIFT(A1,2)', '=BITRSHIFT(A1,2)'] as const
const converted = [2, 10, 8, 40, 2] as const
const original = [0, 3, 3, 4, 0] as const
function accepted<T>(value: T | Refusal): T {
  if (isRefusal(value)) throw new Error(value.message)
  return value
}

it('N05 recalculates bitwise results after XLSX re-import and undo [cap:FN-BITAND] [cap:FN-BITOR] [cap:FN-BITXOR] [cap:FN-BITLSHIFT] [cap:FN-BITRSHIFT]', () => {
  const host = { context: shelfContext },
    book = workbooks.create('Words', host)
  accepted(accepted(book.range('Sheet1!A1:F1')).set([[1, ...formulas]]))
  const copy = accepted(workbooks.importOffice(accepted(book.exportOffice()).bytes, 'Words.xlsx', host))
  const read = () => accepted(accepted(copy.range('Sheet1!B1:F1')).read()).cells[0]?.map((cell) => cell.value)
  expect(read()).toEqual(original)
  accepted(accepted(copy.range('Sheet1!A1')).set([[10]]))
  expect(read()).toEqual(converted)
  accepted(copy.undo())
  expect(read()).toEqual(original)
  accepted(copy.redo())
  expect(read()).toEqual(converted)
  book.dispose()
  copy.dispose()
})
