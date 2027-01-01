import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
export async function compilerConfig(root, names) {
  const file = join(await mkdtemp(join(tmpdir(), 'office-packages-')), 'tsconfig.json'),
    at = (path) => join(root, path)
  await writeFile(
    file,
    JSON.stringify({
      extends: at('tsconfig.base.json'),
      include: names.map((n) => at(`packages/${n}/src`)),
      exclude: ['**/*.test.ts', '**/*.test.tsx', '**/*.cases.ts'].map((pattern) => at(`packages/${pattern}`)),
      compilerOptions: {
        types: ['node'],
        typeRoots: [at('node_modules/@types')],
        lib: ['es2025', 'dom', 'dom.iterable'],
        jsx: 'react-jsx',
        noUnusedLocals: false,
        noUnusedParameters: false,
        noEmit: false,
        declaration: true,
        emitDeclarationOnly: true,
        rootDir: root,
      },
    }),
  )
  return file
}
export async function sharedPackages(root, names) {
  const found = new Map()
  for (const name of names) {
    const file = join(root, 'packages', name, 'package.json')
    if (!existsSync(file)) continue
    const { dependencies } = JSON.parse(await readFile(file, 'utf8'))
    for (const [dependency, wants] of Object.entries({ ...dependencies }))
      if (wants === 'workspace:*' && !dependency.startsWith('@office/'))
        found.set(dependency, await realpath(join(root, 'packages', name, 'node_modules', dependency)))
  }
  return found
}
export async function stopAtStrangers(root, config, shared) {
  const { stdout } = await run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', config, '--listFilesOnly'], {
    cwd: root,
    maxBuffer: 1e8,
  }).catch((error) => {
    throw new Error(`The files to pack cannot be listed, so nothing is packed:\n${error.stdout}${error.stderr}`)
  })
  const here = `${await realpath(root)}${sep}`,
    files = await Promise.all(
      stdout
        .trim()
        .split('\n')
        .map((file) => realpath(join(file))),
    ),
    built = [...shared.values()].map((folder) => `${join(folder, 'dist')}${sep}`),
    isLibrary = (file) =>
      /\.d\.[cm]?ts$/.test(file) &&
      (file.includes(`${sep}node_modules${sep}`) || built.some((folder) => file.startsWith(folder)))
  const strangers = files.filter((file) => !file.startsWith(here) && !isLibrary(file))
  if (strangers.length > 0)
    throw new Error(
      `Nothing was written. ${strangers.length} files that would be packed are not in ${root}, so this copy reaches into another one. Look for an import with a whole path, or for a folder that is only a link:\n${strangers.slice(0, 20).join('\n')}`,
    )
}
