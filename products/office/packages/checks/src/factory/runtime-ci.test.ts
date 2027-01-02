import { parse } from 'yaml'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { Schema } from 'effect'
import { run } from '../../factory/closed/programs.ts'
import { ourRepository } from './small-repository.ts'

const jobs = Schema.Array(
  Schema.Struct({
    folder: Schema.String,
    script: Schema.String,
    shard: Schema.String,
    needs: Schema.String,
    minutes: Schema.Finite,
  }),
)
const top = join(ourRepository, '../..')
const jobsOnGitHub = async (when: '--all' | '--nightly') => {
  const planned = await run(process.execPath, ['scripts/changed.ts', '--jobs', when], { in: top })
  return Schema.decodeUnknownSync(jobs)(JSON.parse(planned.out)).filter(({ folder }) => folder === 'products/office')
}
const reachable = `${dirname(process.execPath)}:${process.env['PATH'] ?? ''}`
const manifest = async () =>
  Schema.decodeUnknownSync(Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) }))(
    JSON.parse(await readFile(join(ourRepository, 'package.json'), 'utf8')),
  ).scripts

it('M04 pins every action and the Node version in every workflow', async () => {
  for (const file of [
    '.github/workflows/ci.yml',
    '.github/workflows/parts.yml',
    '.github/workflows/nightly.yml',
    '.github/workflows/office-release.yml',
    '.github/actions/prepare/action.yml',
    'products/office/.github/actions/engine/action.yml',
    'products/office/.github/actions/samples/action.yml',
  ]) {
    const text = await readFile(join(top, file), 'utf8')
    for (const [, action = ''] of text.matchAll(/uses: (\S+)/g))
      expect(action).toMatch(/^\.\/(products\/office\/)?\.github\/|^[\w/-]+@[a-f0-9]{40}$/)
    for (const [, version] of text.matchAll(/node-version(.*)/g)) expect(version).toBe('-file: .node-version')
    expect(text).not.toMatch(/^\s*(?:- )?run:.*\bbunx?\b/m)
  }
})

it('M04 runs in CI both halves of the check that an agent runs, and lets nothing pass without every job', async () => {
  const its = await jobsOnGitHub('--all'),
    scripts = await manifest(),
    tests = its.filter(({ script }) => script === 'check:tests')
  expect(scripts['check']).toBe('pnpm check:static && pnpm lint && pnpm check:tests')
  for (const script of ['check:static', 'lint']) expect(its.filter((job) => job.script === script)).toHaveLength(1)
  expect(tests.map(({ shard }) => shard)).toEqual(tests.map((_, i) => `${i + 1}/${tests.length}`))
  expect(scripts['check:tests']).toContain(`\${SHARD:+--on=github --share=$SHARD}`)
  for (const script of ['test:package', 'test:image', 'test:service'])
    expect(its.filter((job) => job.script === script)).toHaveLength(1)
  for (const { minutes } of its) expect(minutes).toBe(10)
  const read = (file: string) => readFile(join(ourRepository, 'packaging', file), 'utf8')
  expect(await read('try-packages.sh')).toContain('packaging/packages.mjs')
  for (const required of ['@office/app', 'app/src/server/start.ts', '/v1/description'])
    expect(await read('try-server.sh')).toContain(required)
  const { check } = Schema.decodeUnknownSync(
    Schema.Struct({
      jobs: Schema.Struct({
        check: Schema.Struct({
          needs: Schema.Array(Schema.String),
          if: Schema.Literal('always()'),
          steps: Schema.NonEmptyArray(Schema.Struct({ run: Schema.String })),
        }),
      }),
    }),
  )(parse(await readFile(join(top, '.github/workflows/ci.yml'), 'utf8'))).jobs
  expect(check.needs).toEqual(['plan', 'part', 'proof'])
  const steps = ['set -e', ...check.steps.map((step) => step.run)].join('\n'),
    judged = (PLAN: string, PART: string, JOBS = '[{}]', PROOF = 'success', PROOFS = '["."]') =>
      run('bash', ['-c', steps], { env: { PATH: process.env['PATH'], PLAN, PART, JOBS, PROOF, PROOFS } })
  expect((await judged('success', 'success')).code).toBe(0)
  for (const bad of ['failure', 'cancelled', 'skipped']) {
    expect((await judged('success', bad)).code).not.toBe(0)
    expect((await judged(bad, 'success')).code).not.toBe(0)
    expect((await judged('success', 'success', '[{}]', bad)).code).not.toBe(0)
  }
  expect((await judged('success', 'success', '[{}]', 'skipped', '[]')).code).toBe(0)
  expect((await judged('success', 'success', '[{}]', 'skipped', '')).code).not.toBe(0)
})

it('M04 selects for a pull request tests of every package, the app, the server and the browser', async () => {
  const listed = await run('pnpm', ['check:tests', '--on=github', '--changed=HEAD', '--list'], {
    in: ourRepository,
    env: { ...process.env, SHARD: '' },
  })
  expect(listed.code).toBe(0)
  for (const module of ['core', 'ooxml', 'draw', 'sheet', 'deck', 'doc', 'server', 'react', 'office-addins', 'pdf'])
    expect(listed.out).toContain('packages/' + module + '/src/')
  for (const place of ['app/src/', 'packages/checks/src/server/', 'packages/checks/src/beside-chat/'])
    expect(listed.out).toContain(place)
})

it('M04 reaches the app build from CI and chat with the pinned pnpm command alone', async () => {
  const script = await readFile(join(ourRepository, 'packaging/try-packages.sh'), 'utf8')
  const ci = script.split('\n').find((command) => command.includes('@office/app'))
  const local = (await manifest())['chat']?.split(' && ')[0]?.replace(/^OFFICE_PAGE=chat /, '')
  for (const command of [ci, local]) {
    const args = command?.split(' ') ?? []
    expect(args[0]).toBe('pnpm')
    const help = await run('pnpm', [...args.slice(1), '--help'], {
      in: ourRepository,
      env: { PATH: reachable, TMPDIR: process.env['TMPDIR'], HOME: process.env['HOME'] },
    })
    expect(help.out).toContain('vite build [root]')
    expect(help.code).toBe(0)
  }
})

it('M07 uses one tested focused command in all six workstream prompts', async () => {
  const read = (file: string) => readFile(join(ourRepository, 'docs/coordination', file), 'utf8')
  const guide = await read('README.md')
  const stale: string[] = []
  for (const name of ['sheets', 'documents', 'charts', 'addins', 'boards', 'platform']) {
    const prompt = await read('prompts/' + name + '.md')
    if (!prompt.includes('../README.md#shared-workstation') || /\b(?:bun|npx|vitest)\s/.test(prompt)) stale.push(name)
  }
  expect(stale).toEqual([])
  const command = guide.match(/`(pnpm test --workers=1 --list [^\s`]+)`/)?.[1]?.split(' ') ?? []
  const args = command.slice(1)
  const result = await run('pnpm', args, { in: ourRepository })
  expect(result.code).toBe(0)
  expect(result.out).toContain('packages/core/src/')
  expect((await run('pnpm', [...args, 'missing-suite'], { in: ourRepository })).code).toBe(1)
})

it('C09 runs the guide compiler in a standalone customer project', async () => {
  const guide = await readFile(join(ourRepository, 'docs/guide/put-it-in-your-app.md'), 'utf8')
  const command = guide.match(/^npx tsc\b.*$/m)?.[0]?.split(' ') ?? []
  expect(command.slice(0, 2)).toEqual(['npx', 'tsc'])
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const root = await mkdtemp(join(tmpdir(), 'native-guide-'))
  try {
    await writeFile(
      join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, types: [], noEmit: true }, files: ['example.ts'] }),
    )
    const invoke = () =>
      run(process.execPath, [join(ourRepository, 'node_modules/typescript/bin/tsc'), ...command.slice(2)], { in: root })
    await writeFile(join(root, 'example.ts'), 'export const good:number=1')
    expect((await invoke()).code).toBe(0)
    await writeFile(join(root, 'example.ts'), "export const bad:number='wrong'")
    const bad = await invoke()
    expect(bad.code).not.toBe(0)
    expect(bad.out).toContain('TS2322')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
