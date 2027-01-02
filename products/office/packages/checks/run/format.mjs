import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { changedSince } from '../factory/runtime/changed.ts'

const cwd = fileURLToPath(new URL('../../../', import.meta.url))
const roots = ['packages', 'app', 'plugin', 'packaging']
const write = process.argv[2] === '--write'
const targets = process.argv.slice(write ? 3 : 2).map((name) => name.replace(/^\.\//, '').replace(/\/$/, ''))
const files = [...changedSince(cwd)].filter(
  (path) => roots.some((root) => path.startsWith(root + '/')) && /\.[cm]?[jt]sx?$/.test(path) && existsSync(cwd + path),
)
for (const target of targets) {
  if (!files.some((path) => path === target || path.startsWith(target + '/')))
    throw Error('No changed source matches ' + target)
}
const paths = files
  .filter((path) => targets.length === 0 || targets.some((target) => path === target || path.startsWith(target + '/')))
  .sort()
for (const file of paths) if (!lstatSync(cwd + file).isFile()) throw Error('Expected a regular source file: ' + file)
// Each lane keeps its own files and its own cache, so that a file that did not change is not read twice.
const lanes = Array.from({ length: Math.min(4, availableParallelism()) }, () => [])
for (const path of paths) lanes[createHash('sha256').update(path).digest()[0] % lanes.length].push(path)
const place = createHash('sha256').update(cwd).digest('hex').slice(0, 8)
const format = (files, lane) =>
  new Promise((done) => {
    execFile(
      process.execPath,
      [
        'node_modules/prettier/bin/prettier.cjs',
        '--no-config',
        '--no-editorconfig',
        '--no-semi',
        '--single-quote',
        '--print-width=120',
        '--log-level=warn',
        '--cache',
        '--cache-strategy=content',
        `--cache-location=node_modules/.cache/format-${place}-${lane}-of-${lanes.length}`,
        write ? '--write' : '--check',
        ...files,
      ],
      { cwd, encoding: 'utf8', maxBuffer: 1e8 },
      (error, out, problems) => {
        if (error !== null) {
          process.stdout.write(out + problems || String(error))
          process.exitCode = 1
        }
        done()
      },
    )
  })
await Promise.all(lanes.map((files, lane) => (files.length === 0 ? undefined : format(files, lane))))
console.log('format: ' + paths.length + ' changed source files')
