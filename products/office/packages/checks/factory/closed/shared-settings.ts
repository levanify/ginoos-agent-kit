import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isThere } from './if-there.ts'
import { must } from './programs.ts'

const shared = ['.oxlintrc.json', 'effect.json', 'scripts/lint'],
  reaching = ['.oxlintrc.json', 'tsconfig.base.json']
interface From {
  readonly repository: string
  readonly commit: string
}

export async function bringSharedSettings({ repository, commit }: From, folder: string): Promise<void> {
  const above = (await must('git', ['rev-parse', '--show-cdup'], { in: repository })).trim()
  if (above === '') return
  const inside = join(folder, '.shared'),
    archive = join(folder, '.shared.tar'),
    top = join(repository, above)
  await mkdir(inside)
  await must('git', ['archive', '--format=tar', `--output=${archive}`, commit, '--', ...shared], { in: top })
  await must('tar', ['-xf', archive, '-C', inside])
  await must('rm', [archive])
  for (const path of reaching) {
    const file = join(folder, path)
    if (await isThere(file))
      await writeFile(file, (await readFile(file, 'utf8')).replaceAll(`"${above}`, '"./.shared/'))
  }
}
