import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Schema } from 'effect'
import { expect, it } from 'vitest'

const root = new URL('../../../../', import.meta.url),
  Package = Schema.Struct({
    scripts: Schema.Record(Schema.String, Schema.String),
  })

it('M01 loads every long run in Node itself, and knows each one that a night asks for', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
      fileURLToPath(new URL('packages/checks/run/long.mjs', root)),
    ]),
    runs = [...stdout.matchAll(/^ {2}(\S+) /gm)].map(([, name]) => name ?? ''),
    { scripts } = Schema.decodeUnknownSync(Package)(JSON.parse(await readFile(new URL('package.json', root), 'utf8'))),
    asked = Object.entries(scripts).flatMap(([name, script]) =>
      name.startsWith('nightly:') ? (/long\.mjs ([a-z -]*?) --/.exec(script)?.[1]?.split(' ') ?? []) : [],
    )
  expect(asked).toEqual(expect.arrayContaining(['server-sheet', 'server-merges', 'chart']))
  expect(asked.filter((name) => !runs.some((run) => run === name || run.startsWith(`${name}-`)))).toEqual([])
}, 120_000)
