import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { expect, it } from 'vitest'
import { discover } from '../../factory/runtime/discovery.ts'
import { ourRepository, SmallRepository } from './small-repository.ts'

it('M04 follows the registered document and PDF builders through a rename and retains standalone cases', async () => {
  const repo = await SmallRepository.make()
  try {
    for (const original of [
      'packages/doc/src/layout/section-widths.cases.ts',
      'packages/pdf/src/file/imported-text.cases.ts',
    ]) {
      const raw = await readFile(join(ourRepository, original), 'utf8')
      await repo.put({ [original]: raw })
      expect(discover(repo.folder, false)).toContain(original)
      const path = original.replace('.cases.', '-copy.cases.'),
        file = path.replace('.cases.', '.test.')
      const title = 'M04 reads the fixture [cap:SH-42]',
        method = original.includes('/doc/') ? 'unequal' : 'importSample'
      const suite =
        "import { it, expect } from 'vitest'\nimport { " +
        method +
        " } from './" +
        basename(path) +
        "'\nit('" +
        title +
        "', () => expect(" +
        method +
        ').toBeDefined())\n'
      const writes = async (content: string, source: string) => {
        await repo.put({ [file]: source, [path]: content })
        return discover(repo.folder, false)
      }
      const collected = await writes(raw, suite)
      expect(collected).toContain(file)
      expect(collected).not.toContain(path)
      expect(await writes(raw, suite.replace('import { ' + method, 'import type { ' + method))).toContain(path)
      expect(
        await writes(raw + "\nimport { it as check } from 'node:test'\ncheck('M04 present', () => {})", suite),
      ).toContain(path)
      expect(await writes(raw, suite.replace('./', '../else/'))).toContain(path)
    }
  } finally {
    await repo.remove()
  }
})
