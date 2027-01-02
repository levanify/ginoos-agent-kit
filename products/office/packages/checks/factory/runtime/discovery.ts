import { globSync, readFileSync } from 'node:fs'
import { availableParallelism, loadavg } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { importsIn } from './imports.ts'

const mayTest = /vitest|node:test|\b(?:test|it|describe)\b/
function buildersIn(repository: string, files: readonly string[]): ReadonlySet<string> {
  const read = (path: string): string => readFileSync(join(repository, path), 'utf8')
  const isImported = (path: string): boolean =>
    files.some((file) => {
      if (dirname(file) !== dirname(path) || !/\.test\.tsx?$/.test(file)) return false
      const source = read(file)
      return source.includes(basename(path)) && importsIn(file, source).named.includes('./' + basename(path))
    })
  return new Set(files.filter((path) => /\.cases\.tsx?$/.test(path) && !mayTest.test(read(path)) && isImported(path)))
}

const measured = 'packages/checks/src/speed/',
  onRealPostgres = 'packages/checks/src/failures/'
export function discover(repository: string, speed: boolean): readonly string[] {
  const patterns = speed
    ? [measured + '**/*.test.ts']
    : ['packages/*/src/**/*.{test,cases}.{ts,tsx}', 'app/src/**/*.test.{ts,tsx}']
  const files = globSync(patterns, { cwd: repository }).filter(
    (path) =>
      !path.includes('/node_modules/') && (speed || !path.startsWith(measured)) && !path.startsWith(onRealPostgres),
  )
  const builders = buildersIn(repository, files)
  return files.filter((path) => !builders.has(path)).sort()
}

export function parallelism(speed: boolean, requested?: string): number {
  if (requested !== undefined && !/^[1-6]$/.test(requested)) throw new Error('Choose one to six workers')
  if (speed || process.env['OFFICE_CHECK_SERIAL'] === '1') return 1
  const free = Math.round(availableParallelism() - (loadavg()[0] ?? 0))
  return requested === undefined ? Math.min(6, Math.max(2, free)) : Number(requested)
}
