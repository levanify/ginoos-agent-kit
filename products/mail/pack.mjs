import { mkdirSync, rmSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'))
const folder = 'dist/client'
// Nothing from an earlier run may get into the package.
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder, { recursive: true })
for (const f of ['sdk.js', 'sdk.d.ts']) copyFileSync('dist/' + f, folder + '/' + f)
copyFileSync('LICENSE', folder + '/LICENSE')
copyFileSync('docs/sdk.md', folder + '/README.md')
writeFileSync(
  folder + '/package.json',
  JSON.stringify(
    {
      name,
      version,
      license: 'Apache-2.0',
      type: 'module',
      main: './sdk.js',
      types: './sdk.d.ts',
      exports: { '.': { types: './sdk.d.ts', default: './sdk.js' } },
      private: true,
    },
    null,
    2,
  ),
)
execFileSync('pnpm', ['pack', '--pack-destination', '..'], { cwd: folder, stdio: 'inherit' })
