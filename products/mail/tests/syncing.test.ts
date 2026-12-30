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
