import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { changedSince } from '../factory/runtime/changed.ts'

const cwd = fileURLToPath(new URL('../../../', import.meta.url))
const roots = ['packages', 'app', 'plugin', 'packaging']
// package.json says `oxfmt --check` and `oxfmt --write`, and the rest are the files and folders to look at.
const words = process.argv.slice(2).filter((word) => word !== 'oxfmt'),
  write = words[0] === '--write'
const targets = words
  .filter((word) => !word.startsWith('--'))
  .map((name) => name.replace(/^\.\//, '').replace(/\/$/, ''))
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
if (paths.length > 0)
  try {
    execFileSync(process.execPath, ['../../node_modules/oxfmt/bin/oxfmt', write ? '--write' : '--check', ...paths], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      maxBuffer: 1e8,
    })
  } catch (error) {
    process.stdout.write(error.stdout + error.stderr || String(error))
    process.exitCode = 1
  }
console.log('format: ' + paths.length + ' changed source files')
