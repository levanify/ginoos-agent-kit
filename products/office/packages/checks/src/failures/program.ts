import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ready } from '@agent-kit/testing/program'
import { startServer } from '@office/server'
import { somePeople } from '../server/test-office.ts'

const { DATABASE_URL: owner = '', PORT: port = '', FILES: files = join(tmpdir(), 'office-failures') } = process.env,
  origin = `http://127.0.0.1:${port}`,
  people = somePeople(origin),
  acme = people.organization('Acme'),
  ann = people.person('Ann', acme),
  ben = people.person('Ben', acme),
  cleo = people.person('Cleo', acme),
  elsewhere = people.organization('Elsewhere'),
  zoe = people.person('Zoe', elsewhere)
type Person = typeof ann
const agent = (person: Person, scopes: readonly ('read' | 'write')[], organization = acme) => ({
    authorization: `Bearer ${people.allow(person.id, { organization, scopes })}`,
  }),
  page = ({ cookie }: Person) => ({ cookie, origin }),
  onPages = process.env['ON_PAGES'] !== undefined

const { office } = await startServer({
  database: { owner, password: 'only for these tests' },
  files: join(files, new URL(owner).pathname),
  address: origin,
  port: Number(port),
  people: () => people,
  report: (error) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  },
  tell: (line) => {
    process.stdout.write(`${line}\n`)
  },
})
process.once('SIGTERM', () => {
  void office.close().then(() => process.exit(0))
})
ready({
  origin,
  callers: onPages
    ? {
        able: page(ann),
        without: { person: agent(ann, ['read', 'write']) },
        nobody: agent(ann, []),
        elsewhere: page(zoe),
        losing: page(ben),
      }
    : {
        able: agent(ann, ['read', 'write']),
        without: { read: agent(ann, ['write']), write: agent(ann, ['read']) },
        nobody: agent(ann, []),
        elsewhere: agent(zoe, ['read', 'write'], elsewhere),
        losing: agent(ben, ['read', 'write']),
      },
  more: { cookie: ann.cookie, ben: ben.in(acme), cleo: cleo.in(acme) },
})
