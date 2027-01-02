import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Schema } from 'effect'
import { bringSharedSettings } from '../../factory/runtime/shared-settings.ts'
import { saying } from './test-office.ts'

const real = fileURLToPath(new URL('../../../../', import.meta.url)),
  names = ['core', 'ooxml', 'draw', 'sheet', 'deck', 'doc', 'server', 'react'] as const

describe('packing a copy of the repository', () => {
  let folder: string, first: string, second: string
  const copy = async (name: string): Promise<string> => {
    const root = join(folder, name)
    for (const part of names) {
      await mkdir(join(root, 'packages', part, 'src'), { recursive: true })
      await writeFile(join(root, 'packages', part, 'src/public.ts'), `export const name = '${part}'\n`)
    }
    await cp(join(real, 'packaging'), join(root, 'packaging'), {
      recursive: true,
      filter: (path) => !path.endsWith('/dist'),
    })
    await cp(join(real, 'tsconfig.base.json'), join(root, 'tsconfig.base.json'))
    await bringSharedSettings({ repository: real, commit: 'HEAD' }, root)
    await mkdir(join(root, 'app'))
    await cp(join(real, 'app/package.json'), join(root, 'app/package.json'))
    for (const libraries of ['node_modules', 'app/node_modules'])
      await symlink(join(real, libraries), join(root, libraries))
    return root
  }
  const packs = (root: string): Promise<{ readonly code: unknown; readonly text: string }> =>
    new Promise((go) => {
      execFile(process.execPath, ['packaging/packages.mjs'], { cwd: root }, (error, _, text) => {
        go({ code: error?.code, text })
      })
    })
  const filesOf = async (at: string): Promise<readonly string[]> => {
    const inside = (await readdir(at, { withFileTypes: true })).map(async (file) => {
      const path = join(at, file.name)
      return file.isDirectory() ? [path, ...(await filesOf(path))] : [path]
    })
    return (await Promise.all(inside)).flat().sort()
  }
  beforeAll(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), 'office-two-')))
    first = await copy('first')
    second = await copy('second')
  })
  afterAll(async () => {
    await rm(folder, { recursive: true, force: true })
  })
  const packsAndWrites = async (
    meanwhile = async (): Promise<void> => {},
  ): Promise<{ readonly code: unknown; readonly text: string; readonly wrote: boolean }> => {
    const all = async (): Promise<string> => [...(await filesOf(first)), ...(await filesOf(second))].join(),
      before = await all(),
      [done] = await Promise.all([packs(second), meanwhile()])
    return { ...done, wrote: (await all()) !== before }
  }

  it('V01 stops before it writes anything when a file takes its code from another copy, and names that file', async () => {
    const trial = join(second, 'packages/deck/src/trial.ts')
    await writeFile(trial, `export { name } from '${join(first, 'packages/deck/src/public.ts')}'\n`)
    expect(await packsAndWrites()).toEqual({
      code: 1,
      text: saying(join(first, 'packages/deck/src/public.ts')),
      wrote: false,
    })
    await rm(trial)
  }, 120_000)
  it('V01 stops before it writes anything when a package is only a link to another copy', async () => {
    await rm(join(second, 'packages/doc'), { recursive: true })
    await symlink(join(first, 'packages/doc'), join(second, 'packages/doc'))
    expect(await packsAndWrites()).toEqual({
      code: 1,
      text: saying(join(first, 'packages/doc/src/public.ts')),
      wrote: false,
    })
    await rm(join(second, 'packages/doc'))
    await cp(join(first, 'packages/doc'), join(second, 'packages/doc'), { recursive: true })
  }, 120_000)
  it('V01 goes on from there when every file is its own, also with the libraries in another place', async () => {
    expect(await packsAndWrites()).toEqual({ code: 1, text: saying('The app is not built yet'), wrote: false })
  }, 120_000)
  it('V01 does not count what another program writes meanwhile into the libraries that a copy only links to', async () => {
    const libraries = join(folder, 'libraries'),
      link = join(second, 'packages/deck/node_modules')
    await mkdir(libraries)
    await symlink(libraries, link)
    expect(await packsAndWrites(() => writeFile(join(libraries, 'built-meanwhile.js'), ''))).toEqual({
      code: 1,
      text: saying('The app is not built yet'),
      wrote: false,
    })
    await rm(link)
  }, 120_000)
  it('V01 ships the Apache license, the notice of the MIT license before it and separate third-party notices in every SDK archive [cap:WORK-H4]', async () => {
    const root = await copy('licensed'),
      license = await readFile(join(real, 'LICENSE'), 'utf8'),
      notice = await readFile(join(real, 'NOTICE'), 'utf8')
    expect(license).toMatch(/^\s+Apache License\n\s+Version 2\.0, January 2004\n/)
    for (const words of [
      'MIT License\n\nCopyright (c) 2026 levanify and Agent Office SDK contributors\n\nPermission is hereby granted, free of charge,',
      'The above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.',
      'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,',
    ])
      expect(notice).toContain(words)
    for (const [name, text] of Object.entries({ LICENSE: license, NOTICE: notice }))
      await writeFile(join(root, name), text)
    for (const name of names) {
      const at = join(root, 'packages', name)
      await writeFile(
        join(at, 'package.json'),
        JSON.stringify({ name: '@office/' + name, exports: { '.': './src/public.ts' }, dependencies: {} }),
      )
      await writeFile(join(at, 'README.md'), name)
    }
    for (const path of [
      'app/dist/assets',
      'packages/server/migrations',
      'packages/draw/fonts',
      'packages/draw/src/fonts',
    ])
      await mkdir(join(root, path), { recursive: true })
    await writeFile(join(root, 'packages/draw/fonts/LICENCES.txt'), 'Sample font notice')
    for (const path of ['app/dist/index.html', 'app/dist/in-chat.html', 'packages/draw/src/fonts/font-face.ts'])
      await writeFile(join(root, path), '')
    expect(await packs(root)).toEqual({ code: undefined, text: '' })
    const archives = join(root, 'packaging/dist/archives'),
      files = await readdir(archives)
    expect(files).toHaveLength(names.length)
    for (const file of files) {
      const entry = async (path: string): Promise<string> =>
        (await promisify(execFile)('tar', ['-xOf', join(archives, file), 'package/' + path])).stdout
      expect(
        Schema.decodeUnknownSync(Schema.Struct({ license: Schema.String }))(JSON.parse(await entry('package.json')))
          .license,
      ).toBe('Apache-2.0')
      expect(await entry('LICENSE')).toBe(license)
      expect(await entry('NOTICE')).toBe(notice)
      expect(await entry('THIRD-PARTY-LICENCES.txt')).toContain('Sample font notice')
    }
  }, 120_000)
})
