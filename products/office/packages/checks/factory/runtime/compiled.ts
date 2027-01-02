import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { must } from '../closed/programs.ts'
import { sharedFolder } from './shared-folder.ts'

export const compiled = join(sharedFolder(), 'agent-office-tests', 'compiled')
const workers = join('packages', 'checks', 'factory', 'runtime', 'compiled-workers.ts')
export async function compileWorkers(root: string): Promise<void> {
  if (!existsSync(compiled))
    await must(process.execPath, [workers], { in: root, env: { ...process.env, NODE_COMPILE_CACHE: compiled } })
}
