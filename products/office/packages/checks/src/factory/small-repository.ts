import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'

vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 })
export const ourRepository = fileURLToPath(new URL('../../../../', import.meta.url))
type Files = Readonly<Record<string, string>>
const smallFiles: Files = {
  'package.json': '{ "name": "small", "type": "module" }\n',
  'tsconfig.json':
    '{ "compilerOptions": { "strict": true, "target": "es2025", "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true, "skipLibCheck": true, "types": [] }, "include": ["packages/sheet/src"] }\n',
  'packages/sheet/src/model/average.ts':
    'export const average = (cells: readonly number[]): number => cells.reduce((sum, cell) => sum + cell, 0) / cells.length\n',
  'packages/sheet/src/model/average.test.ts':
    "import { expect, it } from 'vitest'\nimport { average } from './average.ts'\n\nit('N05 works out an average', () => {\n  expect(average([1, 2, 3])).toBe(2)\n})\n",
  'packages/sheet/src/model/largest.ts':
    'export const largest = (cells: readonly number[]): number => Math.max(...cells)\n',
  'packages/sheet/src/model/largest.test.ts':
    "import { expect, it } from 'vitest'\nimport { largest } from './largest.ts'\n\nit('N05 finds the largest', () => {\n  expect(largest([-3, -1])).toBe(-1)\n})\n",
}

export class SmallRepository {
  readonly #folder: string
  private constructor(folder: string) {
    this.#folder = folder
  }
  get folder(): string {
    return this.#folder
  }
  static async make(): Promise<SmallRepository> {
    const made = new SmallRepository(await realpath(await mkdtemp(join(tmpdir(), 'small-repository-'))))
    await symlink(join(ourRepository, 'node_modules'), join(made.folder, 'node_modules'))
    await made.put(smallFiles)
    return made
  }
  async put(files: Files): Promise<void> {
    for (const [path, text] of Object.entries(files)) {
      const at = join(this.folder, path)
      await mkdir(dirname(at), { recursive: true })
      await writeFile(at, text)
    }
  }
  remove(): Promise<void> {
    return rm(this.folder, { recursive: true, force: true })
  }
}
