import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { sharedFolder } from '../runtime/shared-folder.ts'
import { isThere, namesIn } from './if-there.ts'
import { must } from './programs.ts'
import { bringSharedSettings } from './shared-settings.ts'

export interface Place {
  readonly folder: string
  readonly libraries: string
}
interface Wanted {
  readonly repository: string
  readonly commit: string
}
export const keptFromAgents = [
  'experiments',
  'packages/checks/factory/drill',
  'packages/checks/factory/drill.ts',
  'packages/checks/src/factory',
] as const

const mayNotBeInside = /(^|\/)(\.env(\.(?!example$).*)?|\.local|test-files|reference|\.git)(\/|$)/
const notForTheCheck = ['node_modules', '/.closed/', '/given/', '/test-files'].join('\n')
export const placesFolder = async (): Promise<string> => {
  const folder = process.env['FACTORY_PLACES'] ?? join(sharedFolder(), 'agent-office-factory')
  await mkdir(folder, { recursive: true })
  return realpath(folder)
}

const filesIn = async (folder: string): Promise<string> =>
  (await must('find', ['.', '-type', 'f'], { in: folder })).split('\n').toSorted().join('\n')
export async function nearestAbove(folder: string, path: string): Promise<string> {
  for (let at = folder; ; at = dirname(at)) {
    if (await isThere(join(at, path))) return join(at, path)
    if (at === dirname(at)) throw new Error(`There is no ${path} in ${folder} or above it. Run pnpm install first`)
  }
}
const storeOf = async (repository: string): Promise<string> =>
  nearestAbove(dirname(await realpath(join(repository, 'node_modules'))), 'node_modules/.pnpm')
async function librariesOf(repository: string): Promise<string> {
  const print = createHash('sha256')
      .update(await readFile(await nearestAbove(repository, 'pnpm-lock.yaml')))
      .digest('hex')
      .slice(0, 16),
    places = await placesFolder(),
    ours = await storeOf(repository),
    whole = await filesIn(ours)
  for (const name of await namesIn(places)) {
    const folder = join(places, name)
    if (name.startsWith(`node-libraries-${print}`) && (await filesIn(folder)) === whole) return folder
  }
  const folder = await mkdtemp(join(places, `node-libraries-${print}-`))
  await must('cp', [process.platform === 'darwin' ? '-c' : '--reflink=auto', '-R', `${ours}/.`, folder], { minutes: 5 })
  return folder
}
type Moves = (target: string) => Promise<string>
async function copyLinks(from: string, to: string, leftOut: RegExp | undefined, moves: Moves): Promise<void> {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (leftOut?.test(entry.name) === true) continue
    const source = join(from, entry.name),
      target = join(to, entry.name)
    if (entry.isSymbolicLink()) await symlink(relative(to, await moves(resolve(from, await readlink(source)))), target)
    else if (entry.isDirectory()) await copyLinks(source, target, undefined, moves)
    else await cp(source, target)
  }
}
const isBelow = (folder: string, path: string): boolean => !relative(folder, path).startsWith('..')
async function movesInto(repository: string, folder: string): Promise<Moves> {
  const store = await storeOf(repository),
    its = await realpath(repository)
  const moves: Moves = async (target) => {
    if (isBelow(store, target)) return join(folder, 'node_modules/.pnpm', relative(store, target))
    if (isBelow(its, target)) return join(folder, relative(its, target))
    const copy = join(folder, 'node_modules/.shared', basename(target))
    if (await isThere(copy)) return copy
    await cp(target, copy, { recursive: true, filter: (path) => basename(path) !== 'node_modules' })
    if (await isThere(join(target, 'node_modules')))
      await copyLinks(join(target, 'node_modules'), join(copy, 'node_modules'), /^\./, moves)
    return copy
  }
  return moves
}
async function linkLibraries(repository: string, folder: string, libraries: string): Promise<void> {
  const moves = await movesInto(repository, folder)
  await copyLinks(await realpath(join(repository, 'node_modules')), join(folder, 'node_modules'), /^\.(?!bin$)/, moves)
  await symlink(libraries, join(folder, 'node_modules/.pnpm'))
  const inside = await namesIn(join(folder, 'packages'))
  for (const part of ['app', 'plugin', ...inside.map((name) => `packages/${name}`)]) {
    const from = join(repository, part, 'node_modules')
    if ((await isThere(join(folder, part))) && (await isThere(from)))
      await copyLinks(from, join(folder, part, 'node_modules'), /^\./, moves)
  }
}
const git = (folder: string, ...args: readonly string[]): Promise<string> =>
  must(
    'git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'user.name=factory',
      '-c',
      'user.email=factory@localhost',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { in: folder },
  )
export async function commitAll(folder: string, words: string): Promise<void> {
  await git(folder, 'add', '-A')
  await git(folder, 'commit', '--quiet', '--allow-empty', '-m', words)
}

export async function freshCopy({ repository, commit }: Wanted): Promise<Place> {
  const tracked = (await must('git', ['ls-tree', '-r', '--name-only', commit], { in: repository })).split('\n'),
    secret = tracked.find((path) => mayNotBeInside.test(path))
  if (secret !== undefined)
    throw new Error(
      `${secret} is in the repository. It may never reach an agent, so nothing starts before it is removed`,
    )
  const folder = await mkdtemp(join(await placesFolder(), 'place-')),
    libraries = await librariesOf(repository),
    archive = `${folder}.tar`
  await must('git', ['archive', '--format=tar', `--output=${archive}`, commit], { in: repository })
  await must('tar', ['-xf', archive, '-C', folder])
  await rm(archive)
  await bringSharedSettings({ repository, commit }, folder)
  for (const path of keptFromAgents) await rm(join(folder, path), { recursive: true, force: true })
  await git(folder, 'init', '--quiet', '--initial-branch=main')
  await writeFile(join(folder, '.git/info/exclude'), `${notForTheCheck}\n`)
  await commitAll(folder, 'The code as it was when the report came')
  await linkLibraries(repository, folder, libraries)
  for (const part of ['home', 'tmp', 'doors']) await mkdir(join(folder, '.closed', part), { recursive: true })
  return { folder, libraries }
}
export const removeCopy = ({ folder }: Place): Promise<void> => rm(folder, { recursive: true, force: true })
