import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { elementsOf, readXml, type Element } from '@office/ooxml'
import { Schema } from 'effect'
import { InvalidRun, successfulRun } from './junit.ts'

export type Seconds = Readonly<Record<string, number>>
const secondsOfAnUnknownFile = 1,
  longestStart = 10,
  Known = Schema.Record(Schema.String, Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)))
export const knownSeconds = (repository: string): Seconds =>
  Schema.decodeUnknownSync(Known)(
    JSON.parse(readFileSync(join(repository, 'packages/checks/factory/runtime/seconds.json'), 'utf8')),
  )
const casesIn = (node: Element): number =>
  elementsOf(node).reduce(
    (sum, child) => sum + (child.name === 'testcase' ? Number(child.attributes['time'] ?? 0) : casesIn(child)),
    0,
  )
export function secondsIn(reports: readonly string[]): Seconds {
  const lasted = reports.flatMap((raw) =>
    elementsOf(readXml(raw)).map((suite): readonly [string, number] => [
      suite.attributes['file'] ?? '',
      Math.round(Math.min(Number(suite.attributes['time'] ?? 0), casesIn(suite) + longestStart)),
    ]),
  )
  return Object.fromEntries(
    lasted.filter(([, seconds]) => seconds > secondsOfAnUnknownFile).sort(([a], [b]) => (a < b ? -1 : 1)),
  )
}
export function sharesOf(
  files: readonly string[],
  seconds: Seconds,
  count: number,
  together: (file: string) => boolean = () => false,
): readonly (readonly string[])[] {
  const shares = Array.from({ length: count }, () => ({ total: 0, files: new Array<string>() })),
    lasts = (file: string): number => seconds[file] ?? secondsOfAnUnknownFile,
    [first] = shares
  for (const file of files.filter(together)) {
    if (first === undefined) break
    first.total += lasts(file)
    first.files.push(file)
  }
  const others = files.filter((file) => !together(file))
  for (const file of others.sort().sort((a, b) => lasts(b) - lasts(a))) {
    const lightest = shares.reduce((least, share) => (share.total < least.total ? share : least))
    lightest.total += lasts(file)
    lightest.files.push(file)
  }
  return shares.map((share) => share.files.sort())
}
interface Packing {
  readonly least?: number
  readonly together?: (file: string) => boolean
}
export function shareOf(
  files: readonly string[],
  seconds: Seconds,
  asked: string,
  { least = 0, together = () => false }: Packing = {},
): readonly string[] {
  const [, part = '', parts = ''] = /^([1-9]\d?)\/([1-9]\d?)$/.exec(asked) ?? []
  if (part === '' || Number(part) > Number(parts)) throw new InvalidRun(`Choose a share like 3/12, not ${asked}`)
  const total = files.reduce((sum, file) => sum + (seconds[file] ?? secondsOfAnUnknownFile), 0),
    used = least === 0 ? Number(parts) : Math.min(Number(parts), Math.max(1, Math.ceil(total / least)))
  return sharesOf(files, seconds, used, together)[Number(part) - 1] ?? []
}
export function putTogether(
  reports: readonly string[],
  files: readonly string[],
): { readonly files: number; readonly cases: number } {
  const together = new Set<string>()
  let cases = 0
  for (const report of reports) {
    const { tests, inventory } = successfulRun(report)
    cases += tests.length
    for (const file of Object.keys(inventory)) {
      if (together.has(file)) throw new InvalidRun(`${file} ran in two shares`)
      together.add(file)
    }
  }
  const left = files.filter((file) => !together.has(file))
  if (left.length > 0) throw new InvalidRun(`${left.length} test files did not run, starting with ${left[0]}`)
  return { files: together.size, cases }
}
