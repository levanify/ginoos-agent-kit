// What a sync leaves in the list, whatever Gmail and Outlook answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import { fake, must, runs } from './helpers.ts'

const json = Response.json.bind(Response),
  status = (n: number) => new Response(null, { status: n })
const who = (address: string) => ({ emailAddress: { address, name: 'Name of ' + address } })
type Row = Record<string, unknown> & { id: string }
const outlookRow = (id: string, folder = 'inbox'): Row => ({
  id,
  conversationId: 'c-' + id,
  receivedDateTime: '2026-12-30T10:00:00Z',
  lastModifiedDateTime: '2026-12-30T10:00:00Z',
  subject: 'About ' + id,
  bodyPreview: 'Please sign',
  from: who('boss@example.com'),
  toRecipients: [who('me@example.com')],
  ccRecipients: [who('cc@example.com')],
  bccRecipients: [],
  replyTo: [who('reply@example.com')],
  isRead: false,
  flag: { flagStatus: 'notFlagged' },
  categories: ['Work'],
  parentFolderId: folder,
  hasAttachments: true,
  isDraft: false,
  changeKey: 'k1',
  internetMessageId: '<' + id + '@example.com>',
})
/** An Outlook mailbox. `news` holds what the next delta of a folder brings, and `mails` what Outlook has. */
function outlook() {
  const mails = new Map<string, Row>(),
    news: Record<string, Row[]> = {},
    broken = new Set<string>()
  const m = fake('outlook', (path) => {
    const url = new URL('https://x.example' + path),
      [, kind, id = ''] = url.pathname.split('/')
    if (url.pathname.endsWith('/delta')) {
      const value = news[id] ?? []
      delete news[id]
      return json({
        value,
        '@odata.deltaLink': `https://graph.microsoft.com/v1.0/me/mailFolders/${id}/messages/delta?$deltatoken=1`,
      })
    }
    if (kind === 'mailFolders') return json(id ? { id } : { value: [] })
    if (broken.has(id)) return status(500)
    return mails.has(id) ? json(mails.get(id)) : status(404)
  })
  return { ...m, mails, news, broken, list: () => m.db.list(m.a) }
}
/** A Gmail mailbox. Its history is the ids in `history`, and it no longer knows points before `oldest`. */
function gmail() {
  const mails = new Set<string>(),
    history: string[] = [],
    broken = new Map<string, number>(),
    box = { oldest: 0 }
  const m = fake('gmail', (path) => {
    const url = new URL('https://x.example' + path),
      ask = (name: string) => Number(url.searchParams.get(name) ?? 0),
      [, kind, id = ''] = url.pathname.split('/')
    const historyId = String(history.length)
    if (kind === 'profile') return json({ historyId })
    if (kind === 'history') {
      const from = ask('startHistoryId')
      if (from < box.oldest) return status(404)
      return json({ historyId, history: [{ messages: history.slice(from).map((id) => ({ id })) }] })
    }
    if (kind !== 'messages') return json({})
    if (id) {
      if (broken.has(id)) return status(must(broken.get(id)))
      return mails.has(id) ? json({ id, threadId: id, labelIds: ['INBOX'] }) : status(404)
    }
    const from = ask('pageToken'),
      to = from + ask('maxResults')
    const messages = [...mails].reverse().map((id) => ({ id }))
    return json({
      messages: messages.slice(from, to),
      ...(to < messages.length && { nextPageToken: String(to) }),
    })
  })
  return {
    ...m,
    mails,
    broken,
    gmail: box,
    list: () =>
      m.db
        .list(m.a)
        .map((x) => x.id)
        .sort(),
    account: () => must(m.db.accounts()[0]),
    arrive(...ids: string[]) {
      for (const id of ids) {
        mails.add(id)
        history.push(id)
      }
    },
    leave(id: string) {
      mails.delete(id)
      history.push(id)
    },
  }
}
const many = (count: number, name = 'm') =>
  Array.from({ length: count }, (_, n) => name + String(n).padStart(4, '0'))

test('Outlook may name only what changed in a message, and the rest stays as it was', async () => {
  const changed: Partial<Row> = {
    conversationId: 'other',
    receivedDateTime: '2026-12-31T10:00:00Z',
    subject: null,
    bodyPreview: 'New',
    from: who('else@example.com'),
    toRecipients: [],
    ccRecipients: [who('x@example.com')],
    bccRecipients: [who('y@example.com')],
    replyTo: [],
    isRead: true,
    flag: { flagStatus: 'flagged' },
    categories: ['Home'],
    parentFolderId: 'archive',
    hasAttachments: false,
    changeKey: 'k2',
    internetMessageId: '<new@example.com>',
  }
  const after = async (change: Row) => {
    const { box, news, list } = outlook()
    news.inbox = [outlookRow('m1')]
    await box.sync()
    news.inbox = [change]
    await box.sync()
    return must(list()[0])
  }
  const names = Object.keys(changed)
  await fc.assert(
    fc.asyncProperty(fc.subarray(names), async (some) => {
      const change = { id: 'm1', ...Object.fromEntries(some.map((name) => [name, changed[name]])) }
      const { accountId: _a, ...partly } = await after(change)
      const { accountId: _b, ...whole } = await after({ ...outlookRow('m1'), ...change })
      assert.deepEqual(partly, whole)
    }),
    { numRuns: runs, examples: [[['isRead']], ...names.map((name): [string[]] => [[name]])] },
  )
})

test('a change of an Outlook message that is not here yet brings the whole message', async () => {
  const { box, mails, news, list } = outlook()
  mails.set('m1', outlookRow('m1'))
  news.inbox = [
    { id: 'm1', isRead: true },
    { id: 'gone', isRead: true },
  ]
  await box.sync()
  assert.deepEqual(
    list().map((m) => [m.subject, m.from.email]),
    [['About m1', 'boss@example.com']],
  )
})

test('a message that Gmail cannot give holds up no other, is counted, and comes when Gmail can give it', async () => {
  const m = gmail(),
    synced = async (missing: number | undefined) => {
      const account = await m.box.sync()
      assert.deepEqual([account.missing, account.error], [missing, undefined])
    }
  await m.box.sync()
  m.broken.set('m0001', 500)
  m.arrive(...many(9))
  await synced(1)
  assert.deepEqual(
    m.list(),
    many(9).filter((id) => id !== 'm0001'),
  )
  m.arrive(...many(5, 'n'))
  await synced(1)
  assert.equal(m.list().length, 13)
  m.broken.clear()
  await synced(undefined)
  assert.equal(m.list().length, 14)
  // The same for one that was deleted in the meantime.
  m.broken.set('o0000', 500)
  m.arrive(...many(2, 'o'))
  await synced(1)
  m.broken.clear()
  m.mails.delete('o0000')
  await synced(undefined)
  assert.equal(m.list().length, 15)
})

test('one message that Outlook cannot give holds up no other', async () => {
  const { box, mails, news, broken, list } = outlook()
  mails.set('bad', outlookRow('bad'))
  broken.add('bad')
  news.inbox = [{ id: 'bad', isRead: true }, outlookRow('good')]
  assert.equal((await box.sync()).missing, 1)
  assert.deepEqual(
    list().map((m) => m.id),
    ['good'],
  )
  broken.clear()
  assert.equal((await box.sync()).missing, undefined)
  assert.equal(list().length, 2)
})

test('an outage of Gmail ends the sync early, and then everything comes, whatever stays broken', async () => {
  const m = gmail()
  await m.box.sync()
  const news = many(60)
  m.arrive(...news)
  for (const [answer, asked] of [
    [429, 4],
    [500, 4],
  ] as const) {
    for (const id of news) m.broken.set(id, answer)
    const before = m.calls.length
    await assert.rejects(m.box.sync())
    assert.ok(m.calls.length - before <= asked + 2, 'asked ' + (m.calls.length - before) + ' times')
    assert.deepEqual(m.list(), [])
    m.db.change(m.account(), { backoff: 0 })
  }
  // More broken messages than one group holds, and next to each other.
  m.broken.clear()
  for (const id of news.slice(0, 10)) m.broken.set(id, 500)
  for (let pass = 0; pass < 4; pass++) await m.box.sync().catch(() => {})
  assert.deepEqual(m.list(), news.slice(10))
  assert.equal(m.account().missed?.length, 10)
})
