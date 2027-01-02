import { testDatabase } from '@agent-kit/database/testing'
import {
  failureTests,
  type Example,
  type FailureTest,
  type Thing,
  type Tried,
  type World,
} from '@agent-kit/testing/failures'
import { migrate } from '@office/server'
import { Schema } from 'effect'
import { describe, it, type TestContext } from 'vitest'

type Examples = Readonly<Record<string, Example>>
const word = Schema.optional(Schema.String)
const its = Schema.decodeUnknownSync(
  Schema.Struct({
    id: word,
    file: word,
    seen: word,
    cleo: word,
    approvalUrl: word,
    revision: Schema.optional(Schema.Finite),
    results: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String }))),
    shares: Schema.optional(Schema.Array(Schema.Struct({ principal: Schema.String }))),
  }),
)
const fromText = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))
const does = async (world: World, action: string, input: object) => its(await world.call(action, { ...input }))
const fresh = (): string => `g1-${crypto.randomUUID()}`

const made = async (world: World): Promise<Thing> => {
  const { id, revision, seen } = await does(world, 'create', { type: 'document', title: 'Plan', changeId: fresh() })
  return { id, revision, seen }
}
const adds = (thing: Thing, paragraph: string) => {
  const { id, revision, seen } = its(thing)
  return {
    id,
    seen: [seen],
    baseRevision: revision,
    edits: [{ edit: 'insertBlocks', where: 'end', blocks: [{ paragraph }] }],
    changeId: `g1-${paragraph}`,
  }
}
const paragraphs = async (world: World, thing: Thing, words: string): Promise<number> =>
  JSON.stringify(await world.call('fetch', { id: its(thing).id, what: 'content' })).split(words).length - 1

const knowing = { remembers: 'It asks who is in the organisation and keeps that for a while.' },
  reading = { ...knowing, saves: 'It writes down what the agent was shown, and an edit is held against that.' },
  ofFile = { ...reading, on: made }
const alike = 'It saves as create and edit do, which are tried here.'
const byAgents: Examples = {
  fetch: { ...ofFile, input: (thing) => ({ id: its(thing).id, what: 'content' }) },
  create: {
    on: made,
    input: (thing, title) => ({ type: 'document', from: its(thing).id, title, changeId: `g1-${title}` }),
    happened: async (world, _, query) =>
      (await does(world, 'search', { query })).results?.filter(({ title }) => title === query).length ?? 0,
  },
  edit: { on: made, input: adds, happened: paragraphs, behind: ['deleted'] },
  undo: alike,
  restore: alike,
  merge: alike,
  session: alike,
  upload: alike,
  search: 'It reads as fetch does.',
  download: 'It reads as fetch does.',
  open: 'It reads as fetch does.',
  share: 'Only a person gives access.',
  delete: 'Only a person agrees to it.',
  decide: 'Only a person agrees.',
}

const page = async ({ origin, more }: World, route: string, asked?: object) => {
  const [method = 'GET', path = ''] = route.split(' '),
    answer = await fetch(`${origin}${path}`, {
      method,
      headers: { cookie: more['cookie'] ?? '', origin, 'content-type': 'application/json' },
      ...(asked === undefined ? {} : { body: JSON.stringify(asked) }),
    }),
    text = await answer.text()
  if (!answer.ok) throw new Error(`The page said ${answer.status} ${text}`)
  return its(fromText(text))
}
const cleoIn = async (world: World, thing: Thing): Promise<number> => {
  const { id, cleo } = its(thing),
    { shares } = await page(world, `GET /v1/sharing/${id}`)
  return shares?.filter(({ principal }) => principal === cleo).length ?? 0
}
const madeByHand = async (world: World): Promise<Thing> => {
  const { id } = await page(world, 'POST /v1/create', { type: 'document', title: 'Plan', changeId: fresh() })
  return { id, cleo: world.more['cleo'] }
}
const goingAway = async (world: World): Promise<Thing> => {
  const { id: file } = its(await madeByHand(world)),
    { approvalUrl } = await page(world, 'POST /v1/delete', { id: file, changeId: fresh() })
  return { file, id: approvalUrl?.split('/').at(-1) }
}
const byPeople: Examples = {
  'see who has access': {
    ...knowing,
    at: 'GET /v1/sharing/:id',
    on: madeByHand,
    input: (thing) => ({ id: its(thing).id }),
  },
  'give access': {
    at: 'POST /v1/sharing/:id',
    on: madeByHand,
    input: (thing) => ({ id: its(thing).id, principal: its(thing).cleo, role: 'editor' }),
    happened: cleoIn,
  },
  'agree to delete a file': {
    at: 'POST /v1/decide',
    on: goingAway,
    input: (thing) => {
      const { id } = its(thing)
      return { id, decisions: [{ item: id, choice: 'approve' }], changeId: `g1-${id}` }
    },
    happened: async (world, thing) => {
      const { results = [] } = await page(world, 'POST /v1/search', { limit: 500 })
      return results.some(({ id }) => id === its(thing).file) ? 0 : 1
    },
    again: ['invalid'],
    keeps: 'Only the person who asked for it can agree to it.',
  },
}

const sharingOf = (thing: Thing): string => `/v1/sharing/${its(thing).id}`
const about: Omit<Tried, 'actions'> = {
  program: new URL('program.ts', import.meta.url),
  database: testDatabase,
  firstUse: { why: 'It makes the files of whoever comes first.', by: (world) => page(world, 'POST /v1/search', {}) },
  comesRound: 3_000,
  asSeenBy: async (world, thing, who) => {
    const { id, seen } = its(thing)
    if (seen === undefined) return thing
    const { ok, data } = await world.ask('fetch', { id }, who)
    return ok ? { ...thing, seen: its(data).seen } : thing
  },
  losing: {
    give: (world, thing) => page(world, `POST ${sharingOf(thing)}`, { principal: world.more['ben'], role: 'owner' }),
    take: (world, thing) => page(world, `DELETE ${sharingOf(thing)}`, { principal: world.more['ben'] }),
  },
  programs: 'It starts workers that read and draw files, which have no others and are ended at once.',
  queue: 'Its jobs only read what it saved itself, and ask nobody outside.',
  released: (url) => migrate(url, 'only for these tests'),
}
const lists: readonly (readonly [string, Partial<Tried> & Pick<Tried, 'actions'>])[] = [
  ['what agents do', { actions: byAgents, leaveOut: { manyServers: 'The other list starts eight servers already.' } }],
  [
    'what people do',
    {
      actions: byPeople,
      env: { ON_PAGES: '1' },
      mcp: 'What agents do is the other list.',
      leaveOut: { interrupt: 'What agents do goes the same way through the server.' },
    },
  ],
]
const judged = (run: FailureTest['run'], t: TestContext): Promise<void> => run(t)
describe.each(lists)('%s', { concurrent: true }, (name, tried) => {
  const at = lists.findIndex(([each]) => each === name)
  for (const { name: says, options, run } of failureTests({ ...about, ...tried }, at))
    it(says, (t) => judged(run, t), options.timeout)
})
