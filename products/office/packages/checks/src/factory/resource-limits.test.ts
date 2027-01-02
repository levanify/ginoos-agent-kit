import { traceCompiler } from './trace-compiler.ts'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../../factory/runtime/programs.ts'

const probe = `
import { appendFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const job = process.argv[1].split('/').at(-1)
appendFileSync('steps', 'start ' + job + '\\n')
if (job === 'tests.ts') {
  writeFileSync('args', args.join(' '))
}
setTimeout(() => appendFileSync('steps', 'end ' + job + '\\n'), 40)
`
it('M07 bounds compiler and test concurrency while collecting every failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'office-serial-'))
  try {
    const scripts = 'packages/checks/run/'
    const install = async (path: string): Promise<void> => {
      const dest = join(root, path)
      await mkdir(dirname(dest), { recursive: true })
      if (path === scripts + 'check.mjs' || path === scripts + 'types.mjs')
        await copyFile(new URL('../../../../' + path, import.meta.url), dest)
      else await writeFile(dest, probe)
    }
    for (const file of ['check', 'types', 'lint', 'format', 'rules', 'capabilities'])
      await install(scripts + file + '.mjs')
    await install('packages/checks/factory/runtime/tests.ts')
    await copyFile(new URL('../../../../package.json', import.meta.url), join(root, 'package.json'))
    await symlink(new URL('../../../../node_modules', import.meta.url), join(root, 'node_modules'))
    await traceCompiler(root, true)
    const result = await run(
      process.execPath,
      [scripts + 'check.mjs', 'pnpm lint:own', 'pnpm typecheck', 'pnpm check:format', '--all'],
      {
        in: root,
        env: { OFFICE_CHECK_SERIAL: '1' },
      },
    )
    const read = (name: string): Promise<string> => readFile(join(root, name), 'utf8')
    expect(result.code).toBe(1)
    expect(result.out).toContain('typecheck: FAILED')
    expect(result.out).toContain('browser.ts(1,14): error TS2322')
    expect(result.out).toContain('tests: passed')
    const steps = [
      'lint.mjs',
      'tsconfig.engine.json',
      'tsconfig.browser.json',
      'tsconfig.server.json',
      'tsconfig.beside.json',
      'format.mjs',
      'rules.mjs',
      'capabilities.mjs',
      'tests.ts',
    ]
    expect((await read('steps')).trim().split('\n')).toEqual(steps.flatMap((job) => ['start ' + job, 'end ' + job]))
    expect(await read('args')).toContain('--workers=1')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
