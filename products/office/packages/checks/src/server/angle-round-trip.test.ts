import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { OfficePackage } from '@office/ooxml'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'

const formulas = [
  '=DEGREES(ACOS(A1))',
  '=DEGREES(ASIN(A1))',
  '=DEGREES(ATAN(A1))',
  '=DEGREES(ACOT(A1))',
  '=DEGREES(ATAN2(A1,1))',
] as const
const original = [0, 90, 45, 45, 45] as const
const updated = [180, -90, -45, 135, 135] as const
function accepted<T>(result: T | Refusal): T {
  if (isRefusal(result)) throw new Error(result.message)
  return result
}

it('N05 recalculates angles on XLSX reopen [cap:FN-ACOS] [cap:FN-ASIN] [cap:FN-ACOT] [cap:FN-ATAN] [cap:FN-ATAN2]', () => {
  const host = { context: shelfContext },
    source = workbooks.create('Directions', host)
  accepted(accepted(source.range('Sheet1!A1:F1')).set([[1, ...formulas]]))
  const bytes = accepted(source.exportOffice()).bytes
  const sheet = OfficePackage.open(bytes).text('xl/worksheets/sheet1.xml')
  for (const formula of formulas)
    expect(sheet).toContain('>' + formula.slice(1).replace('ACOT(', '_xlfn.ACOT(') + '</f>')
  const copy = accepted(workbooks.importOffice(bytes, 'Directions.xlsx', host))
  const read = () => accepted(accepted(copy.range('Sheet1!B1:F1')).read()).cells[0]?.map((cell) => cell.value)
  expect(read()).toEqual(original)
  accepted(accepted(copy.range('Sheet1!A1')).set([[-1]]))
  expect(read()).toEqual(updated)
  accepted(copy.undo())
  expect(read()).toEqual(original)
  accepted(copy.redo())
  expect(read()).toEqual(updated)
  expect(accepted(accepted(source.range('Sheet1!A1')).read()).cells[0]?.[0]?.value).toBe(1)
  source.dispose()
  copy.dispose()
})
