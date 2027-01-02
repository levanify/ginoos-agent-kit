import { execFileSync, spawnSync } from 'node:child_process'
import { posix } from 'node:path'

const git = (repository: string, ...args: readonly string[]): string =>
    execFileSync('git', args, { cwd: repository, encoding: 'utf8', maxBuffer: 1 << 28 }),
  asked = (repository: string, ...args: readonly string[]): string | undefined => {
    const { status, stdout } = spawnSync('git', args, { cwd: repository, encoding: 'utf8' })
    return status === 0 ? stdout.trim() : undefined
  }

export function startOf(repository: string, base?: string): string {
  if (base !== undefined) return git(repository, 'merge-base', base, 'HEAD').trim()
  const shared = asked(repository, 'merge-base', 'origin/main', 'HEAD'),
    isNew = shared !== undefined && shared !== asked(repository, 'rev-parse', 'HEAD'),
    start = isNew ? shared : asked(repository, 'rev-parse', '--verify', '--quiet', 'HEAD^1')
  if (start === undefined)
    throw new Error('There is no older commit to compare with. Fetch one: git fetch --deepen=1, or name it')
  return start
}

export function changedSince(repository: string, base?: string): ReadonlySet<string> {
  const top = git(repository, 'rev-parse', '--show-toplevel').trim(),
    place = git(repository, 'rev-parse', '--show-prefix').trim(),
    paths =
      git(top, 'diff', '--relative', '--name-only', '--no-renames', '-z', startOf(repository, base)) +
      git(top, 'ls-files', '--others', '--exclude-standard', '-z')
  return new Set(
    paths
      .split('\0')
      .filter((path) => path !== '')
      .map((path) => posix.relative(`/${place}`, `/${path}`)),
  )
}
