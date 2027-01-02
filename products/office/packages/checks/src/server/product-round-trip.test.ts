import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { OfficePackage } from '@office/ooxml'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'

const formulas = ['=FACT(A1)', '=FACTDOUBLE(A1)', '=PERMUT(A1,2)', '=PERMUTATIONA(A1,2)'] as const
const original = [24, 8, 12, 16] as const
const updated = [120, 15, 20, 25] as const
function accepted<T>(result: T | Refusal): T {
  if (isRefusal(result)) throw new Error(result.message)
  return result
}

it('N05 recalculates factorials and ordered choices on XLSX reopen [cap:FN-FACT] [cap:FN-FACTDOUBLE] [cap:FN-PERMUT] [cap:FN-PERMUTATIONA]', () => {
  const host = { context: shelfContext },
    source = workbooks.create('Orders', host)
  accepted(accepted(source.range('Sheet1!A1:E1')).set([[4, ...formulas]]))
  const bytes = accepted(source.exportOffice()).bytes
  const sheet = OfficePackage.open(bytes).text('xl/worksheets/sheet1.xml')
  for (const [index, formula] of formulas.entries()) {
    const spelling = formula.startsWith('=PERMUTATIONA') ? '_xlfn.' : ''
    expect(sheet).toContain('>' + spelling + formula.slice(1) + '</f><v>' + String(original[index]) + '</v>')
  }
  const copy = accepted(workbooks.importOffice(bytes, 'Orders.xlsx', host))
  const read = () => accepted(accepted(copy.range('Sheet1!B1:E1')).read()).cells[0]?.map((cell) => cell.value)
  expect(read()).toEqual(original)
  accepted(accepted(copy.range('Sheet1!A1')).set([[5]]))
  expect(read()).toEqual(updated)
  accepted(copy.undo())
  expect(read()).toEqual(original)
  accepted(copy.redo())
  expect(read()).toEqual(updated)
  expect(accepted(accepted(source.range('Sheet1!A1')).read()).cells[0]?.[0]?.value).toBe(4)
  source.dispose()
  copy.dispose()
})
