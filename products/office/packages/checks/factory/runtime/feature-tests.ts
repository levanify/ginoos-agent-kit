import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function testsOf(repository: string, all: readonly string[], feature: string): readonly string[] {
  const files = all.filter((file) => readFileSync(join(repository, file), 'utf8').includes(`[cap:${feature}]`))
  if (files.length === 0) throw new Error('No test names the feature ' + feature)
  return files
}
