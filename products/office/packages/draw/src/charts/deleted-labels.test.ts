import { childrenOf, elementsOf, readXml, type Element } from '@office/ooxml'
import { expect, it } from 'vitest'
import { faultIn } from './assembled.ts'
import { faultsIn } from './chart-faults.ts'

const main = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const read = (words: string): Element => readXml(`<c:dLbls xmlns:c="${main}">${words}</c:dLbls>`)
const inChart = (words: string): readonly string[] =>
  faultsIn(
    {
      xml: readXml(
        `<c:chartSpace xmlns:c="${main}"><c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:order val="0"/><c:dLbls>${words}</c:dLbls></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`,
      ),
    },
    false,
  ).filter((fault) => fault.includes('c:dLbl'))
const gone = '<c:delete val="1"/>',
  shown = '<c:showVal val="1"/>',
  point = (words: string): string => `<c:dLbl><c:idx val="1"/>${words}</c:dLbl>`

it('H11 lets the label of one point stand beside the deleted labels of its series, as CT_DLbls does [cap:TC11]', () => {
  for (const label of [point(shown), point(gone), point(shown) + point(gone).replace('"1"', '"2"')]) {
    expect(faultIn('c:dLbls', elementsOf(read(label + gone)))).toBeUndefined()
    expect(inChart(label + gone)).toEqual([])
  }
})

it('H11 still refuses what says how deleted labels look, and a label inside a label [cap:TC11]', () => {
  for (const look of [shown, '<c:dLblPos val="t"/>', '<c:separator>, </c:separator>']) {
    expect(faultIn('c:dLbls', elementsOf(read(gone + look)))).toMatch(/^c:delete and c:\w+ exclude each other/)
    expect(inChart(gone + look)).toEqual(['c:dLbls is deleted and still says how it looks'])
    const [label] = childrenOf(read(point(gone + look)), 'c:dLbl')
    expect(faultIn('c:dLbl', label === undefined ? [] : elementsOf(label))).toMatch(/^c:delete and c:\w+ exclude/)
    expect(inChart(point(gone + look))).toEqual(['c:dLbl is deleted and still says how it looks'])
  }
  for (const words of [point(shown), point(shown) + gone]) {
    const [label] = childrenOf(read(point(words)), 'c:dLbl')
    expect(faultIn('c:dLbl', label === undefined ? [] : elementsOf(label))).toBe('c:dLbl has no place in c:dLbl')
    expect(inChart(point(words))).toContain('c:dLbl does not belong in c:dLbl')
  }
})
