// What is stored stays readable, for this version and for the one before. tests/fixtures/stored.json holds the rows and
// the tables of version 0.2.0. `SAVE_STORED=1` with the code of an older version writes them again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Detail, Submission } from '../src/sdk.ts'
import { newAccount, type Store } from './promised.ts'
import { grant, input, key, must, person, store } from './helpers.ts'

type Row = Record<string, string | number | null>
const file = 'tests/fixtures/stored.json'
const tables = ['accounts', 'messages', 'submissions', 'doubted', 'sends', 'connecting']
const kept: { rows: Record<string, Row[]>; columns: Row[]; indexes: Row[] } = JSON.parse(
  readFileSync(file, 'utf8'),
)
/** What a sealed body says, read without the code of the store. */
function opened(body: unknown): Record<string, unknown> {
  const b = Buffer.from(String(body), 'base64')
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString())
}
const all = async (db: Store, table: string) =>
  (await db.db.all<Row>('SELECT * FROM ' + table)).map(({ number: _, busy_until: __, ...row }) => row)
const plain = (rows: Row[]) =>
  rows
    .map((row) => JSON.stringify('body' in row ? { ...row, body: opened(row.body) } : row))
    .sort()
    .map((row): Row => JSON.parse(row))
const structure = async (db: Store) => ({
  columns: await db.db.all<Row>(
    `SELECT table_name, column_name, data_type, is_nullable, column_default, collation_name, is_identity
     FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  ),
  indexes: await db.db.all<Row>(
    "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname",
  ),
})
const states = ['checking', 'submitted', 'sent', 'rejected'] as const
const message = (accountId: string, id: string): Detail => ({
  accountId,
  id,
  thread: 't',
  revision: 'r',
  date: 1767225600000,
  from: { email: 'maya@example.com', name: 'Maya' },
  to: [{ email: input.from }],
  cc: [],
  bcc: [],
  replyTo: [],
  subject: 'Ideas',
  preview: 'Hi Alex',
  folder: 'inbox',
  unread: true,
  starred: false,
  tags: ['Team'],
  hasFiles: true,
  internetId: '<a@example.com>',
  references: ['<b@example.com>'],
  text: 'Hi Alex',
  html: '<p>Hi Alex</p>',
  files: [{ name: 'a.txt', type: 'text/plain', size: 5, data: 'SGVsbG8=', cid: 'c', remoteId: 'f' }],
  omitted: ['Attached mail'],
})
/** Fills an empty store with one of everything that it can hold. */
async function fill(db: Store) {
  const live = newAccount('me', 'gmail', input.from, { ...grant, expires: 1767225600000 }, 'studio'),
    demo = newAccount('me', 'outlook', input.from)
  Object.assign(live, {
    watch: { id: 'lease', renew: 1767225600000, secret: 'lease-secret' },
    checkpoints: { history: '7', complete: '1', settings: '1767225600000' },
    folders: { INBOX: 'inbox', own: 'other' },
    collections: [{ id: 'Team', name: 'Team', kind: 'label' }],
    missed: ['m9'],
    backoff: 1767225600000,
    error: 'Provider limit reached. Retry later.',
    pushError: true,
    synced: 1767225600000,
    signature: 'Best,\nAlex',
  })
  for (const a of [live, demo]) {
    await db.insert(a)
    await db.put(a, message(a.id, 'm1'))
  }
  await db.doubt(live, [message(live.id, 'm1')])
  for (const state of states) {
    const s: Submission = { id: state, draftId: 'd-' + state, revision: 'r', state: 'checking' }
    await db.reserve(live, { ...s, at: 1767225600000, subject: 'Ideas' })
    await db.record(live, { ...s, at: 1767225600000, subject: 'Ideas', state, messageId: 'm2' })
  }
  const about = {
    owner: 'me',
    verifier: 'v',
    browser: 'b',
    provider: 'gmail' as const,
    expires: 4102444800000,
  }
  await db.begin('state', { ...about, accountId: live.id, organization: 'studio' })
  await db.begin('new', { ...about, accountId: undefined, organization: null })
}

if (process.env.SAVE_STORED)
  test('save what this version stores', async () => {
    const db = await store(false)
    await fill(db)
    const rows = Object.fromEntries(
      await Promise.all(tables.map(async (name) => [name, await all(db, name)] as const)),
    )
    writeFileSync(file, JSON.stringify({ rows, ...(await structure(db)) }, null, 1) + '\n')
  })

test('rows of the version before are read, and written again so that it could read them', async () => {
  const db = await store(false)
  for (const table of tables)
    for (const row of must(kept.rows[table])) {
      const names = Object.keys(row)
      const marks = names.map((_, i) => '$' + (i + 1)).join(', ')
      await db.db.run(`INSERT INTO ${table}(${names.join(', ')}) VALUES(${marks})`, Object.values(row))
    }
  const before = plain(must(kept.rows.accounts))
  for (const a of await db.accounts(person('me', 'studio'))) {
    await db.change(a, {})
    for (const { id } of await db.list(a)) await db.put(a, await db.get(a, id))
    for (const state of states) {
      const s = await db.submission(a, state)
      if (s) await db.record(a, s)
    }
  }
  assert.deepEqual(plain(await all(db, 'accounts')), before)
  assert.deepEqual(plain(await all(db, 'messages')), plain(must(kept.rows.messages)))
  assert.deepEqual(plain(await all(db, 'submissions')), plain(must(kept.rows.submissions)))
  const state = await db.finish('state')
  await db.begin('state', must(state))
  const started = await db.finish('new')
  await db.begin('new', must(started))
  assert.deepEqual(plain(await all(db, 'connecting')), plain(must(kept.rows.connecting)))
  assert.equal(await db.finish('unknown'), undefined)
})

/** The order of the fields means nothing. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered)
  if (typeof value !== 'object' || !value) return value
  const fields = Object.entries(value).map(([name, inner]) => [name, ordered(inner)] as const)
  return Object.fromEntries(fields.sort(([a], [b]) => (a < b ? -1 : 1)))
}
test('what is stored today has the same shape as before', async () => {
  const db = await store(false)
  await fill(db)
  const ids = new Map<unknown, string>()
  /** Without the ids of accounts, which are new each time. */
  const steady = (rows: Row[]) => {
    for (const { id, body, account } of rows)
      if (body && account === undefined && id) ids.set(id, 'account ' + opened(body).provider)
    const named = JSON.stringify(plain(rows), (_, value) => ids.get(value) ?? value)
    return (JSON.parse(named) as Row[]).map((row) => JSON.stringify(ordered(row))).sort()
  }
  for (const table of tables.filter((name) => name !== 'sends')) {
    assert.deepEqual(steady(await all(db, table)), steady(must(kept.rows[table])), table)
  }
})

test('the tables of the version before are still there, column by column', async () => {
  const { columns, indexes } = await structure(await store())
  for (const row of [...kept.columns, ...kept.indexes])
    assert.ok(
      [...columns, ...indexes].some((one) => JSON.stringify(one) === JSON.stringify(row)),
      JSON.stringify(row),
    )
})
