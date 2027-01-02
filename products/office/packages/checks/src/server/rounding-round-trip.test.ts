import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { OfficePackage } from '@office/ooxml'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'

const formulas = [
  '=EVEN(A1)',
  '=ODD(A1)',
  '=CEILING.PRECISE(A1,2)',
  '=FLOOR.PRECISE(A1,2)',
  '=ISO.CEILING(A1,2)',
  '=RADIANS(A1)',
  '=DEGREES(A1)',
  '=SQRTPI(A1)',
] as const
const original = [
  6,
  5,
  6,
  4,
  6,
  expect.closeTo(0.07504915783575616, 13),
  expect.closeTo(246.37185190625397, 11),
  expect.closeTo(3.6754385330782107, 13),
]
const updated = [
  -6,
  -5,
  -4,
  -6,
  -4,
  expect.closeTo(-0.07504915783575616, 13),
  expect.closeTo(-246.37185190625397, 11),
  '#NUM!',
]
function accepted<T>(result: T | Refusal): T {
  if (isRefusal(result)) throw new Error(result.message)
  return result
}

it('N05 preserves mathematical spellings and results across XLSX edits [cap:FN-EVEN] [cap:FN-ODD] [cap:FN-CEILING_PRECISE] [cap:FN-ISO_CEILING] [cap:FN-FLOOR_PRECISE] [cap:FN-DEGREES] [cap:FN-RADIANS] [cap:FN-SQRTPI]', () => {
  const host = { context: shelfContext },
    source = workbooks.create('Steps', host)
  accepted(accepted(source.range('Sheet1!A1:I1')).set([[4.3, ...formulas]]))
  const bytes = accepted(source.exportOffice()).bytes
  const sheet = OfficePackage.open(bytes).text('xl/worksheets/sheet1.xml')
  for (const formula of formulas) {
    const spelling = formula.includes('.PRECISE') ? '_xlfn.' : ''
    expect(sheet).toContain('>' + spelling + formula.slice(1) + '</f>')
  }
  const copy = accepted(workbooks.importOffice(bytes, 'Steps.xlsx', host))
  const read = () =>
    accepted(accepted(copy.range('Sheet1!B1:I1')).read()).cells[0]?.map((cell) => cell.error ?? cell.value)
  expect(read()).toEqual(original)
  accepted(accepted(copy.range('Sheet1!A1')).set([[-4.3]]))
  expect(read()).toEqual(updated)
  accepted(copy.undo())
  expect(read()).toEqual(original)
  accepted(copy.redo())
  expect(read()).toEqual(updated)
  source.dispose()
  copy.dispose()
})
