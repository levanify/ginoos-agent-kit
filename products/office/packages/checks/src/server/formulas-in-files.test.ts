import { isRefusal, type Refusal } from '@office/core'
import { shelfContext } from '@office/draw'
import { OfficePackage } from '@office/ooxml'
import { workbooks } from '@office/sheet'
import { expect, it } from 'vitest'
import { formulasInFiles, type FormulaRow } from './formulas-in-files.data.ts'

function accepted<T>(result: T | Refusal): T {
  if (isRefusal(result)) throw new Error(result.message)
  return result
}

function reopens({ formulas, original, updated, end, prefixed, beside }: FormulaRow) {
  const host = { context: shelfContext },
    source = workbooks.create('Calculations', host)
  if (beside !== undefined) accepted(accepted(source.range(beside.at)).set(beside.values.map((row) => [...row])))
  accepted(accepted(source.range('Sheet1!A1:' + end)).set([[0.5, ...formulas]]))
  const bytes = accepted(source.exportOffice()).bytes
  const sheet = OfficePackage.open(bytes).text('xl/worksheets/sheet1.xml')
  for (const formula of formulas) {
    const body = formula.slice(1)
    expect(sheet).toContain('>' + (prefixed ? body.replace(prefixed, '_xlfn.$1(') : body) + '</f>')
  }
  const copy = accepted(workbooks.importOffice(bytes, 'Calculations.xlsx', host))
  const read = () => accepted(accepted(copy.range('Sheet1!B1:' + end)).read()).cells[0]?.map((cell) => cell.value)
  expect(read()).toEqual(original)
  accepted(accepted(copy.range('Sheet1!A1')).set([[0.25]]))
  expect(read()).toEqual(updated)
  accepted(copy.undo())
  expect(read()).toEqual(original)
  accepted(copy.redo())
  const redone = read()
  expect(accepted(accepted(source.range('Sheet1!A1')).read()).cells[0]?.[0]?.value).toBe(0.5)
  source.dispose()
  copy.dispose()
  return redone
}

it.each(formulasInFiles)('N05 keeps $names through an XLSX file, a later change, undo and redo', (row) => {
  expect(reopens(row)).toEqual(row.updated)
})
