import { execFileSync } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../../../', import.meta.url))
const baseline = '571a0931a2cf488653086c0fe0ab1a39c2fefa8b'
const roots = ['packages', 'app', 'plugin', 'packaging']
// package.json says `oxfmt --check` and `oxfmt --write`, and the rest are the files and folders to look at.
const words = process.argv.slice(2).filter((word) => word !== 'oxfmt'),
  write = words[0] === '--write'
const targets = words
  .filter((word) => !word.startsWith('--'))
  .map((name) => name.replace(/^\.\//, '').replace(/\/$/, ''))
function git(...args) {
  return execFileSync('git', [...args, '--', ...roots], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)
}
const changed = git('diff', '--relative', '--name-only', '--no-renames', '--diff-filter=ACMT', '-z', baseline)
const added = git('ls-files', '--others', '--exclude-standard', '-z')
const files = [...new Set([...changed, ...added])].filter((path) => /\.[cm]?[jt]sx?$/.test(path))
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
