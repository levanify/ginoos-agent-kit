import { existsSync } from 'node:fs'
import { appendFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { run } from './programs.ts'
import { compileWorkers } from './compiled.ts'
import { databaseOfTests, testContainer } from './database.ts'
import { execute } from './execute.ts'
import { discover, parallelism } from './discovery.ts'
import { testsOf } from './feature-tests.ts'
import { changedSince } from './changed.ts'
import { quickOf } from './quick.ts'
import { needsMore, needsPoppler, needsPublicFiles, runnable } from './needs-more.ts'
import { asAnnotation, asSummary, type Problem } from './problems.ts'
import { knownSeconds, shareOf } from './shares.ts'
import { toolsFor } from './tools.ts'

const { values, positionals } = parseArgs({
  options: {
    workers: { type: 'string' },
    report: { type: 'string' },
    list: { type: 'boolean' },
    speed: { type: 'boolean' },
    quick: { type: 'boolean' },
    changed: { type: 'string' },
    feature: { type: 'string', multiple: true },
    share: { type: 'string' },
    on: { type: 'string' },
  },
  allowPositionals: true,
})
const root = process.cwd(),
  speed = values.speed === true,
  workers = parallelism(speed, values.workers)
const report = values.report
if (report !== undefined) {
  const parent = await realpath(dirname(report)),
    temp = await realpath(tmpdir())
  if (!report.endsWith('.xml') || !parent.startsWith(temp + '/') || values.list === true)
    throw new Error('Use a private temporary directory for the XML report')
  await rm(report, { force: true })
}
const all = discover(root, speed),
  selected = new Set<string>()
for (const filter of positionals) {
  const path = relative(root, filter)
  const matches = all.filter((file) => file === path || file.startsWith(path + '/'))
  if (matches.length === 0) throw new Error('Unknown suite ' + filter)
  for (const file of matches) selected.add(file)
}
for (const feature of values.feature ?? []) for (const file of testsOf(root, all, feature)) selected.add(file)
const asked = selected.size === 0 ? all : [...selected].sort(),
  isGitHub = values.on === 'github',
  isQuick = values.quick === true,
  wanted = runnable(asked, values.on, isGitHub || existsSync(join(root, 'reference'))),
  chosen = isQuick ? quickOf(wanted, knownSeconds(root), changedSince(root, values.changed)) : wanted,
  secondsWorthAShare = 120,
  packing = isQuick
    ? { least: secondsWorthAShare, together: (file: string) => needsPoppler(file) || needsPublicFiles(file) }
    : {},
  files = values.share === undefined ? chosen : shareOf(chosen, knownSeconds(root), values.share, packing)
for (const file of asked.filter((one) => !wanted.includes(one)))
  process.stderr.write(`Left out ${file}, because it needs ${needsMore[file]}\n`)
if (chosen.length === 0) throw new Error('No tests found')
if (files.length === 0) process.stdout.write('The other shares run all tests that this change needs\n')
else if (values.list === true) process.stdout.write(files.join('\n') + '\n')
else {
  if (isGitHub) await toolsFor(root, files)
  if (files.some((file) => file.startsWith('packages/checks/src/'))) {
    const needsDatabase = process.env['OFFICE_TEST_DATABASE'] === undefined,
      [address] = await Promise.all([needsDatabase ? databaseOfTests() : undefined, compileWorkers(root)])
    if (address !== undefined) {
      process.env['OFFICE_TEST_DATABASE'] = address
      process.env['OFFICE_TEST_CONTAINER'] = testContainer
    }
  }
  const { code, out } = await run('git', ['rev-parse', '--show-prefix'], { in: root }),
    place = code === 0 ? out.trim() : ''
  const problems: Problem[] = [],
    summary = process.env['GITHUB_STEP_SUMMARY'],
    { xml, failed } = await execute(
      root,
      files,
      workers,
      true,
      (found) => problems.push(...found),
      values.share === undefined ? {} : knownSeconds(root),
    ).finally(async () => {
      for (const problem of problems) process.stdout.write(asAnnotation(problem, place))
      if (problems.length > 0 && summary !== undefined) await appendFile(summary, asSummary(problems))
    })
  if (failed) throw new Error('Test process failed')
  if (report !== undefined) await writeFile(report, xml, { flag: 'wx', mode: 0o600 })
}
