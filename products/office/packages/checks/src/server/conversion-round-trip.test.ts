import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'

const formulas = [
  '=BIN2OCT(A1)',
  '=BIN2HEX(A1)',
  '=BIN2DEC(A1)',
  '=OCT2BIN(A1)',
  '=OCT2HEX(A1)',
  '=OCT2DEC(A1)',
  '=HEX2BIN(A1)',
  '=HEX2OCT(A1)',
  '=HEX2DEC(A1)',
  '=DEC2BIN(A1)',
  '=DEC2OCT(A1)',
  '=DEC2HEX(A1)',
  '=BASE(A1,2)',
  '=DECIMAL(A1,2)',
] as const
const converted = ['2', '2', 2, '1000', '8', 8, '10000', '20', 16, '1010', '12', 'A', '1010', 2] as const
const original = ['1', '1', 1, '1', '1', 1, '1', '1', 1, '1', '1', '1', '1', 1] as const
function accepted<T>(value: T | Refusal): T {
  if (isRefusal(value)) throw new Error(value.message)
  return value
}

it('N05 recalculates engineering conversions after XLSX re-import and undo [cap:FN-BIN2OCT] [cap:FN-BIN2HEX] [cap:FN-BIN2DEC] [cap:FN-OCT2BIN] [cap:FN-OCT2HEX] [cap:FN-OCT2DEC] [cap:FN-HEX2BIN] [cap:FN-HEX2OCT] [cap:FN-HEX2DEC] [cap:FN-DEC2BIN] [cap:FN-DEC2OCT] [cap:FN-DEC2HEX] [cap:FN-BASE] [cap:FN-DECIMAL]', () => {
  const host = { context: shelfContext },
    book = workbooks.create('Digits', host)
  accepted(accepted(book.range('Sheet1!A1:O1')).set([[1, ...formulas]]))
  const copy = accepted(workbooks.importOffice(accepted(book.exportOffice()).bytes, 'Digits.xlsx', host))
  const read = () => accepted(accepted(copy.range('Sheet1!B1:O1')).read()).cells[0]?.map((cell) => cell.value)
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
