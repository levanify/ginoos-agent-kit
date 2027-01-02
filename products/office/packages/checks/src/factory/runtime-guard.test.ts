import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../../factory/runtime/programs.ts'
import { ourRepository, SmallRepository } from './small-repository.ts'

it('M07 gives a test no settings of the computer, and fails one that tries the internet in silence', async () => {
  const repo = await SmallRepository.make(),
    runner = join(ourRepository, 'packages/checks/factory/runtime/tests.ts'),
    settings = 'packages/doc/src/model/settings.test.ts',
    internet = 'packages/doc/src/model/internet.test.ts'
  const start = (file: string) =>
    run(process.execPath, [runner, '--workers=1', '--report=' + join(repo.folder, 'all.xml'), file], {
      in: repo.folder,
      env: { ...process.env, OFFICE_KEY_OF_SOMEBODY: 'marker' },
    })
  try {
    await repo.put({
      [settings]:
        "import { it, expect } from 'vitest'\nit('M07 sees no key', () => expect(process.env.OFFICE_KEY_OF_SOMEBODY).toBeUndefined())\n",
      [internet]:
        "import { connect } from 'node:net'\nimport { it } from 'vitest'\nit('M07 hides its attempt', () => new Promise((done) => {\n  const socket = connect(9, '192.0.2.1')\n  const end = () => { socket.destroy(); done() }\n  socket.on('error', end)\n  setTimeout(end, 200)\n}))\n",
    })
    expect((await start(settings)).code).toBe(0)
    const tried = await start(internet)
    expect(tried.code).not.toBe(0)
    expect(tried.out).toContain('192.0.2.1')
  } finally {
    await repo.remove()
  }
}, 60_000)

it('M07 keeps built pages and compiled workers for the next run of tests', async () => {
  const repo = await SmallRepository.make(),
    runner = join(ourRepository, 'packages/checks/factory/runtime/tests.ts'),
    file = 'packages/doc/src/model/shared.test.ts',
    shared = join(ourRepository, 'packages/checks/factory/runtime/shared-folder.ts')
  try {
    await repo.put({
      [file]: `import { appendFileSync } from 'node:fs'\nimport { tmpdir } from 'node:os'\nimport { it } from 'vitest'\nimport { sharedFolder } from ${JSON.stringify(shared)}\nit('M07 says its folders', () => appendFileSync('folders', sharedFolder() + ' ' + tmpdir() + '\\n'))\n`,
    })
    for (let n = 0; n < 2; n++)
      expect((await run(process.execPath, [runner, '--workers=1', file], { in: repo.folder })).code).toBe(0)
    const lines = (await readFile(join(repo.folder, 'folders'), 'utf8')).trim().split('\n'),
      [first = [], second = []] = lines.map((line) => line.split(' '))
    expect(second[0]).toBe(first[0])
    expect(second[1]).not.toBe(first[1])
  } finally {
    await repo.remove()
  }
}, 60_000)
