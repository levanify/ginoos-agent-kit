import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { needsPoppler, needsPublicFiles } from './needs-more.ts'
import { must, run } from './programs.ts'

export async function toolsFor(root: string, files: readonly string[]): Promise<void> {
  const poppler = async (): Promise<void> => {
    if ((await run('sh', ['-c', 'command -v pdftotext'])).code === 0) return
    const install = ['apt-get', 'install', '--yes', '--no-install-recommends', 'poppler-utils']
    if ((await run('sudo', install)).code === 0) return
    await must('sudo', ['apt-get', 'update'])
    await must('sudo', install)
  }
  const publicFiles = async (): Promise<void> => {
    if (existsSync(join(root, 'reference'))) return
    await must(process.execPath, ['packages/checks/factory/samples.ts'], { in: root })
  }
  await Promise.all([
    files.some(needsPoppler) ? poppler() : undefined,
    files.some(needsPublicFiles) ? publicFiles() : undefined,
  ])
}
