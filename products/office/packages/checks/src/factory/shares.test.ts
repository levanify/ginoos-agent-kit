import { globSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../../factory/runtime/programs.ts'
import { discover } from '../../factory/runtime/discovery.ts'
import { InvalidRun } from '../../factory/runtime/junit.ts'
import { needsMore, runnable } from '../../factory/runtime/needs-more.ts'
import { always, areas, quickOf } from '../../factory/runtime/quick.ts'
import { knownSeconds, putTogether, secondsIn, shareOf, sharesOf } from '../../factory/runtime/shares.ts'
import { ourRepository, SmallRepository } from './small-repository.ts'

const report = (file: string, state = ''): string =>
  `<testsuites tests="1" failures="${state === '' ? 0 : 1}" skipped="0"><testsuite name="${file}" file="${file}" tests="1" failures="${state === '' ? 0 : 1}" skipped="0"><testcase name="M07 works" classname="" file="${file}">${state}</testcase></testsuite></testsuites>`
const one = 'packages/doc/src/one.test.ts',
  two = 'packages/doc/src/two.test.ts'

it('M07 gives every test file to exactly one share, and no share much more work than another', () => {
  const files = discover(ourRepository, false),
    seconds = knownSeconds(ourRepository),
    shares = sharesOf(files, seconds, 12),
    totals = shares.map((share) => share.reduce((sum, file) => sum + (seconds[file] ?? 1), 0))
  expect(shares.flat().sort()).toEqual([...files])
  expect(Math.max(...totals) / Math.min(...totals)).toBeLessThan(1.1)
  expect(shareOf(files, seconds, '3/12')).toEqual(shares[2])
  for (const wrong of ['0/12', '13/12', '3', 'a/b']) expect(() => shareOf(files, seconds, wrong)).toThrow(InvalidRun)
})
it('M07 accepts the shares together only when every file ran once and passed', () => {
  const both = [report(one), report(two)]
  expect(putTogether(both, [one, two])).toEqual({ files: 2, cases: 2 })
  expect(() => putTogether([report(one)], [one, two])).toThrow(InvalidRun)
  expect(() => putTogether([...both, report(one)], [one, two])).toThrow(InvalidRun)
  expect(() => putTogether([report(one), report(two, '<failure type="Error" message="no" />')], [one, two])).toThrow(
    InvalidRun,
  )
})
it('M07 runs for a change the quick tests of its area, those that it changes, and always a few with a server', () => {
  const files = discover(ourRepository, false),
    seconds = knownSeconds(ourRepository),
    chosen = (...changed: readonly string[]) => quickOf(files, seconds, new Set(changed)),
    slow = 'packages/checks/src/beside-chat/camera-narration.test.ts',
    doors = 'packages/checks/src/access/doors.test.ts',
    isIn = (place: string) => (file: string) => file.startsWith(place)
  expect(always.filter((file) => !files.includes(file))).toEqual([])
  expect(chosen('packages/checks/src/gone.test.ts')).toEqual([...always].sort())
  expect(chosen(slow)).toEqual([...always, slow].sort())
  expect(chosen('docs/plan.md', '../../products/crm/src/x.ts').some(isIn('packages/sheet/'))).toBe(false)
  const ofDocuments = chosen('packages/doc/src/model/paragraph.ts')
  expect(ofDocuments.some(isIn('packages/doc/'))).toBe(true)
  expect(ofDocuments.some(isIn('packages/sheet/'))).toBe(false)
  expect(chosen('packages/server/src/public.ts')).toContain(doors)
  const everything = chosen()
  for (const wide of [
    'packages/core/src/public.ts',
    'package.json',
    'packages/checks/src/server/test-office.ts',
    'new',
  ])
    expect(chosen('packages/doc/src/public.ts', wide)).toEqual(everything)
  for (const each of ['core', 'ooxml', 'draw', 'sheet', 'deck', 'doc', 'pdf', 'server', 'react', 'office-addins'])
    expect(everything.some(isIn(`packages/${each}/src/`))).toBe(true)
})
it('M07 names each folder with tests in a row of the table, and no folder that is gone', () => {
  const folderOf = (file: string) =>
      /^packages\/checks\/src\/[^/]+\/|^packages\/[^/]+\/|^app\//.exec(file)?.[0] ?? file,
    named = new Set(Object.values(areas).flat()),
    everywhere = ['packages/core/', 'packages/ooxml/', 'packages/checks/src/long-runs/'],
    folders = new Set(discover(ourRepository, false).map(folderOf))
  expect([...folders].filter((folder) => !named.has(folder) && !everywhere.includes(folder))).toEqual([])
  for (const place of [...Object.keys(areas), ...named])
    expect([place, globSync(`${place}*`, { cwd: ourRepository }).length > 0]).toEqual([place, true])
})
it('M07 leaves shares without files when there is little to run, and keeps in one share what needs more programs', () => {
  const files = ['a', 'b', 'c', 'd'].map((name) => `packages/doc/src/${name}.test.ts`),
    [a = '', b = '', c = '', d = ''] = files,
    packing = { least: 60, together: (file: string) => file === b || file === d },
    shares = ['1/8', '2/8', '3/8', '8/8'].map((share) => shareOf(files, { [a]: 50, [c]: 50 }, share, packing))
  expect(shares.slice(2)).toEqual([[], []])
  expect(shares.flat().sort()).toEqual(files)
  expect(shares.filter((share) => share.includes(b))).toEqual(shares.filter((share) => share.includes(d)))
})
it('M07 learns from the reports how long each file takes, without the build that the first browser waits for', () => {
  const lasted = (file: string, all: number, its: number): string =>
    report(file).replace('<testsuite ', `<testsuite time="${all}" `).replace('<testcase ', `<testcase time="${its}" `)
  expect(secondsIn([lasted(one, 50, 6), lasted(two, 0.4, 0.3)])).toEqual({ [one]: 16 })
})
it('M07 leaves out on GitHub only the files that need a Mac or the public Office files, all of which are there', () => {
  const files = discover(ourRepository, false),
    without = (place: string | undefined, hasPublicFiles: boolean) => {
      const run = new Set(runnable(files, place, hasPublicFiles))
      return files.filter((file) => !run.has(file))
    }
  expect(without(undefined, true)).toEqual([])
  expect(without('github', false)).toEqual(Object.keys(needsMore))
  const publicFiles = without(undefined, false)
  expect(publicFiles).not.toEqual([])
  expect(without('github', true)).toEqual(Object.keys(needsMore).filter((file) => !publicFiles.includes(file)))
  expect(() => runnable(files, 'elsewhere', true)).toThrow(InvalidRun)
})
it('M07 goes on after a file that breaks in a share, and names every failing test for GitHub', async () => {
  const repo = await SmallRepository.make(),
    summary = join(repo.folder, 'summary.md'),
    fails = (what: string) => `import { expect, it } from 'vitest'\nit('M07 fails', () => { ${what} })\n`,
    crashing = 'packages/checks/src/access/crashing.test.ts',
    wrong = 'packages/doc/src/model/wrong.test.ts'
  try {
    await repo.put({
      'packages/checks/factory/runtime/seconds.json': '{}',
      [crashing]: fails("throw new RangeError('no such program | here')"),
      [wrong]: fails('expect(1).toBe(2)'),
    })
    const runner = join(ourRepository, 'packages/checks/factory/runtime/tests.ts'),
      ran = await run(process.execPath, [runner, '--share=1/1', '--workers=1'], {
        in: repo.folder,
        env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
      }),
      told = await readFile(summary, 'utf8')
    expect(ran.code).not.toBe(0)
    for (const file of [crashing, wrong]) {
      expect(ran.out).toContain(`::error file=${file}::M07 fails: `)
      expect(told).toContain(`| ${file} | M07 fails | `)
    }
    expect(told.trim().split('\n')).toHaveLength(4)
  } finally {
    await repo.remove()
  }
})
