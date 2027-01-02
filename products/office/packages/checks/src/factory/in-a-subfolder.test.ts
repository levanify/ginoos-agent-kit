import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { changedSince, startOf } from '../../factory/runtime/changed.ts'
import './small-repository.ts'

const source = 'packages/sheet/src/model/sum.ts',
  shared = 'packages/product/src/http.ts'
let top: string, product: string, start: string

const git = (...args: readonly string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {
    cwd: top,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
const put = async (path: string, words: string): Promise<void> => {
  await mkdir(dirname(join(top, path)), { recursive: true })
  await writeFile(join(top, path), words)
}
const commit = async (path: string): Promise<string> => {
  await put(path, 'export {}\n')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'a step')
  return git('rev-parse', 'HEAD')
}
beforeAll(async () => {
  top = await realpath(await mkdtemp(join(tmpdir(), 'in-a-subfolder-')))
  product = join(top, 'products/office')
  git('init', '--quiet', '--initial-branch=main')
  start = await commit('products/office/package.json')
  await commit(`products/office/${source}`)
  await commit(shared)
})
afterAll(() => rm(top, { recursive: true, force: true }))

it('M07 finds the files that a branch changes by their path in the product, also outside of it and not committed yet', async () => {
  expect([...changedSince(product, start)].sort()).toEqual([`../../${shared}`, source])
  const added = 'packages/sheet/src/model/new.test.ts'
  await put(`products/office/${added}`, 'export {}\n')
  expect([...changedSince(product, 'HEAD')]).toEqual([added])
  await rm(join(product, added))
})
it('M07 compares a branch with the place where it left main, and main or a checkout of one merge with the commit before', async () => {
  expect(startOf(product)).toBe(git('rev-parse', 'HEAD^1'))
  git('update-ref', 'refs/remotes/origin/main', start)
  expect(startOf(product)).toBe(start)
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  expect(startOf(product)).toBe(git('rev-parse', 'HEAD^1'))
  const first = join(top, 'first')
  git('clone', '--quiet', '--depth=1', `file://${top}`, first)
  expect(() => startOf(first)).toThrow()
  await rm(first, { recursive: true })
})
