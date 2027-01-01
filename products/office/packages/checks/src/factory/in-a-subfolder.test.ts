import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { globSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { must } from '../../factory/closed/programs.ts'
import { fingerprint } from '../../factory/expanded/catalog.ts'
import { commitNow, ProofHistory } from '../../factory/expanded/history.ts'
import { readChange } from '../../factory/gate/change.ts'
import { damagesSince } from '../../factory/nightly/night.ts'
import { changedSince } from '../../factory/runtime/quick.ts'
import { ourRepository } from './small-repository.ts'

const source = 'packages/sheet/src/model/sum.ts',
  test = 'packages/sheet/src/model/sum.test.ts',
  wrong = 'export const isMore = (a: number, b: number): boolean => a < b\n',
  right = wrong.replace('<', '>'),
  title = 'N05 says which number is larger',
  text = `it('${title}')\n`
let top: string, product: string, start: string, failing: string, fixed: string, careless: string

const git = async (...args: readonly string[]): Promise<string> =>
  (
    await must('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {
      in: top,
    })
  ).trim()
const put = async (files: Readonly<Record<string, string>>): Promise<void> => {
  for (const [path, words] of Object.entries(files)) {
    await mkdir(dirname(join(product, path)), { recursive: true })
    await writeFile(join(product, path), words)
  }
}
const commit = async (files: Readonly<Record<string, string>>): Promise<string> => {
  await put(files)
  await git('add', '-A')
  await git('commit', '--quiet', '-m', 'a step')
  return git('rev-parse', 'HEAD')
}
beforeAll(async () => {
  top = await realpath(await mkdtemp(join(tmpdir(), 'in-a-subfolder-')))
  product = join(top, 'products/office')
  await git('init', '--quiet', '--initial-branch=main')
  start = await commit({ 'docs/coverage/specifications.json': '[{"id":"ONE"},{"id":"TWO"}]', [source]: wrong })
  failing = await commit({ [test]: text })
  fixed = await commit({ [source]: right })
  careless = await commit({ 'packages/sheet/src/model/two.test.ts': text, [source]: `${right}\n` })
  await commit({ [source]: `${right}\n\n` })
})
afterAll(() => rm(top, { recursive: true, force: true }))

const proven = (build: string, file: string): Promise<void> => {
  const history = new ProofHistory(new Map())
  history.build(build)
  history.red(build, { id: 'ONE', file, title, digest: fingerprint(text), paths: [source], report: 'red.json' })
  return history.verify(product, (path) => path.startsWith('packages/') && !path.endsWith('.test.ts'))
}
it('M04 accepts a first failure in a product below the top of the repository [cap:WORK-G1]', async () => {
  await expect(proven(failing, test)).resolves.toBeUndefined()
})
it('M04 refuses there a first failure whose commit holds the fix as well [cap:WORK-G1]', async () => {
  await expect(proven(careless, 'packages/sheet/src/model/two.test.ts')).rejects.toThrow(
    `red commit includes implementation in ${source}`,
  )
})
it('M07 finds the files that a branch changes in the product, by their path in it', async () => {
  expect(changedSince(product, start).has(test)).toBe(true)
  const added = 'packages/sheet/src/model/new.test.ts'
  await put({ [added]: text })
  expect(changedSince(product, 'HEAD').has(added)).toBe(true)
  await rm(join(product, added))
})
it('M01 finds the code to damage at night in what changed in the product', async () => {
  const damages = await damagesSince(product, start, fixed)
  expect(damages.map(({ file }) => file)).toContain(source)
})
it('M04 reads a change of the product by its paths in the product, from a commit, a patch and a folder', async () => {
  const change = await readChange({ repository: product, base: start, change: fixed }),
    patch = join(top, 'change.patch'),
    folder = await mkdtemp(join(tmpdir(), 'changed-copy-'))
  expect(change.files.map(({ path }) => path).sort()).toEqual([test, source].sort())
  try {
    await writeFile(patch, change.patch)
    expect(await readChange({ repository: product, base: start, change: patch })).toEqual(change)
    for (const [path, words] of Object.entries({
      'docs/coverage/specifications.json': await readFile(join(product, 'docs/coverage/specifications.json'), 'utf8'),
      [source]: right,
      [test]: text,
    })) {
      await mkdir(dirname(join(folder, path)), { recursive: true })
      await writeFile(join(folder, path), words)
    }
    expect(await readChange({ repository: product, base: start, change: folder })).toEqual(change)
  } finally {
    await rm(patch, { force: true })
    await rm(folder, { recursive: true })
  }
})
it('M04 has no call of git that counts paths from the top of the repository', async () => {
  const files = globSync(['packages/checks/**/*.{ts,mjs}', 'packaging/*.mjs'], {
      cwd: ourRepository,
      exclude: ['**/node_modules/**', '**/dist/**'],
    }),
    found: string[] = []
  for (const file of files) {
    const code = await readFile(join(ourRepository, file), 'utf8')
    for (const [call] of code.matchAll(/['"]diff(?:-tree)?['"],(?:\s*(?:'[^'\n]*'|"[^"\n]*"|\w+),)*[^\]\n)]*/g))
      if (/--name-only|--name-status/.test(call) && !call.includes('--relative')) found.push(`${file}: ${call}`)
    for (const [call] of code.matchAll(/\bgit\b['"]?[,(]\s*\[?\s*['"]show['"],[^\]\n)]*/g))
      if (/:/.test(call) && !call.includes(':./')) found.push(`${file}: ${call}`)
  }
  expect(files.length).toBeGreaterThan(500)
  expect(found).toEqual([])
})
it('M04 finds every commit that a record of evidence names', async () => {
  const named = new Set<string>()
  for (const file of globSync('docs/coverage/evidence/**/*.json', { cwd: ourRepository }))
    for (const [, build = ''] of (await readFile(join(ourRepository, file), 'utf8')).matchAll(
      /"build"\s*:\s*"([0-9a-f]{40})"/g,
    ))
      named.add(commitNow(build))
  expect(named.size).toBeGreaterThan(1000)
  const known = new Set((await must('git', ['rev-list', 'HEAD'], { in: ourRepository })).split('\n'))
  expect([...named].filter((commit) => !known.has(commit))).toEqual([])
})
