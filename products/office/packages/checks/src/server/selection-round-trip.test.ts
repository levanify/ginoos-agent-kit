import { OfficePackage } from '@office/ooxml'
import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'

const formulas = ['=COMBIN(A1,2)', '=COMBINA(A1,2)'] as const
const converted = [45, 55] as const
const original = [6, 10] as const
function accepted<T>(value: T | Refusal): T {
  if (isRefusal(value)) throw new Error(value.message)
  return value
}

it('N05 recalculates selection results after XLSX re-import and undo [cap:FN-COMBIN] [cap:FN-COMBINA]', () => {
  const host = { context: shelfContext },
    book = workbooks.create('Selections', host)
  accepted(accepted(book.range('Sheet1!A1:C1')).set([[4, ...formulas]]))
  const bytes = accepted(book.exportOffice()).bytes
  const sheet = OfficePackage.open(bytes).text('xl/worksheets/sheet1.xml')
  expect(sheet).toContain('>COMBIN(A1,2)</f><v>6</v>')
  expect(sheet).toContain('>_xlfn.COMBINA(A1,2)</f><v>10</v>')
  const copy = accepted(workbooks.importOffice(bytes, 'Selections.xlsx', host))
  const read = () => accepted(accepted(copy.range('Sheet1!B1:C1')).read()).cells[0]?.map((cell) => cell.value)
  expect(read()).toEqual(original)
  accepted(accepted(copy.range('Sheet1!A1')).set([[10]]))
  expect(read()).toEqual(converted)
  accepted(copy.undo())
  expect(read()).toEqual(original)
  accepted(copy.redo())
  expect(read()).toEqual(converted)
  expect(accepted(accepted(book.range('Sheet1!A1')).read()).cells[0]?.[0]?.value).toBe(4)
  book.dispose()
  copy.dispose()
})
