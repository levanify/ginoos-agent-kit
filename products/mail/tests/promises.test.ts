// What Agent Mail promises to the person whose mail it holds. Each test covers every operation or
// every kind of failure, so that a new one is covered too.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backgroundSync } from '../src/background.ts'
import { safe } from '../src/content.ts'
import type { Overview } from '../src/sdk.ts'
import { operation } from '../src/service.ts'
import { Store } from '../src/store.ts'
import { client, fake, grant, input, key, must, origin, setup } from './helpers.ts'

const post = (body: unknown, headers: Record<string, string>) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'x-mail-client': '1', 'content-type': 'application/json', ...headers },
})
/** A valid input for every operation, about the message or draft `id`. */
const inputs = (id: string, revision: string, thread: string) =>
  ({
    sync: {},
    settings: { name: 'Taken', signature: '' },
    disconnect: {},
    open: { messageId: id },
    thread: { thread },
    draft: { ...input, draftId: id, revision },
    discard: { draftId: id, revision },
    send: { draftId: id, revision, key: 'k' },
    status: { key: 'k' },
    update: { ids: [id], action: { type: 'trash' } },
  }) satisfies Record<(typeof operation.options)[number], unknown>

test('no operation, search or connection reaches the account of somebody else', async () => {
  const { app, db, a, two, box, other } = setup()
  const d = await box.drafts.save(input)
  const sent = await box.drafts.save(input)
  await box.send(must(sent.draftId), sent.revision, 'k')
  const before = [db.account(a.owner, a.id), db.list(a)]
  for (const [op, body] of Object.entries(inputs(d.id, d.revision, d.thread))) {
    const res = await app.request(origin + '/api/' + a.id + '/' + op, post(body, { cookie: two.cookie }))
    assert.equal(res.status, 404, op)
    assert.deepEqual(await res.json(), { code: 'missing', message: 'This item is unavailable.' }, op)
  }
  await assert.rejects(other.search({ accountId: a.id }), /unavailable/)
  await assert.rejects(other.searchProvider('Maya', a.id), /unavailable/)
  await assert.rejects(other.connect('gmail', a.id), /unavailable/)
  assert.deepEqual([db.account(a.owner, a.id), db.list(a)], before)
  assert.equal((await box.open(d.id)).subject, input.subject)
})

test('nothing answers without a signed-in person, and an outage of Agent Access lets nobody in', async () => {
  const { app, a, people, one } = setup()
  const paths = ['connect', 'find', 'search', ...operation.options.map((op) => a.id + '/' + op)]
  const agent = 'Bearer ' + people.allow(one.id)
  const status = async (path: string, headers: Record<string, string>) =>
    (await app.request(origin + '/api/' + path, post({}, headers))).status
  for (const path of paths) {
    assert.equal(await status(path, {}), 401, path)
    // Mail has no tools for AI. A token that Agent Access gave to an agent opens nothing.
    assert.equal(await status(path, { authorization: agent }), 401, path)
  }
  people.away = true
  for (const path of paths) assert.equal(await status(path, { cookie: one.cookie }), 500, path)
  people.away = false
  assert.equal(await status('search', { cookie: one.cookie }), 200)
})

test('there is no MCP address, and no package for MCP or for models', async () => {
  const { app, one } = setup()
  assert.equal((await app.request(origin + '/mcp', post({}, { cookie: one.cookie }))).status, 404)
  const packages = readFileSync('pnpm-lock.yaml', 'utf8').matchAll(/^ {2}'?(@?[^@'\s]+)@[^\s]+:/gm)
  const names = [...new Set([...packages].map((m) => must(m[1])))]
  assert.ok(names.includes('hono'))
  const forbidden =
    /mcp|modelcontextprotocol|^@agent-kit\/|^agent-kit|^openai$|^@openai\/|^@anthropic-ai\/|^@google\/genai$|^ai$|^@ai-sdk\/|langchain/
  assert.deepEqual(
    names.filter((name) => forbidden.test(name)),
    [],
    "Mail stays outside Agent Kit, because of Google's rules on AI access to mail. See AGENTS.md.",
  )
})

/** Everything that the process prints while the test runs. */
function printed(t: TestContext) {
  const lines: string[] = []
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, name, (...args: unknown[]) => void lines.push(args.map(String).join(' ')))
  return lines
}
// The first is short and comes first, because an error of JSON.parse quotes only a few characters.
const secrets = ['Body4711', 'stranger@private.example', grant.access, grant.refresh, client.secret]
const leaked = secrets.join(' ')
const failures: Record<string, () => Response> = {
  'an error page': () => new Response(leaked, { status: 400 }),
  'an outage': () => Response.json({ error: { message: leaked } }, { status: 503 }),
  'a quota error': () => new Response('rateLimit ' + leaked, { status: 403 }),
  'text that is not JSON': () => new Response(leaked),
  'JSON of another shape': () =>
    Response.json({ [leaked]: leaked, value: [{ id: { leaked } }], messages: leaked }),
  'a broken connection': () => {
    throw new Error('connect failed: ' + leaked)
  },
}
for (const provider of ['gmail', 'outlook'] as const)
  for (const [name, answer] of Object.entries(failures))
    test(
      provider + ' fails with ' + name + ': no error, log or account repeats mail, addresses or tokens',
      async (t) => {
        const lines = printed(t)
        let status = 0
        for (const [op, body] of Object.entries(inputs('m', 'r', 't'))) {
          const { app, db, a, one } = fake(provider, answer)
          const row = { ...input, accountId: a.id, id: 'm', thread: 't', revision: 'r', date: 1, preview: '' }
          const empty = { from: { email: '' }, to: [], cc: [], bcc: [], replyTo: [], tags: [] }
          db.put(a, { ...row, ...empty, folder: 'inbox', unread: true, starred: false, hasFiles: false })
          const res = await app.request(
            origin + '/api/' + a.id + '/' + op,
            post(body, { cookie: one.cookie }),
          )
          const text = await res.text()
          status = Math.max(status, res.status)
          const error = db.accounts(one.id)[0]?.error ?? ''
          for (const secret of secrets)
            for (const place of [text, error, ...lines])
              assert.ok(!place.includes(secret), op + ' repeats ' + secret)
        }
        assert.ok(status >= 400, 'The provider failed, and no operation said so.')
      },
    )

test('the owner does get the mail, but no secret of the account', async () => {
  const { sdk, box } = fake('outlook', () =>
    Response.json({ id: 'm', subject: 'Hi', body: { contentType: 'text', content: secrets[0] } }),
  )
  assert.equal((await box.open('m')).text, secrets[0])
  const overview: Overview = await sdk.overview()
  const allowed = 'aliases collections demo email id name partial provider signature synced'
  assert.equal(Object.keys(must(overview.accounts[0])).sort().join(' '), allowed)
})

test('an unreadable answer to a send stays uncertain and is not sent again', async () => {
  let sends = 0
  const { box, db, a } = fake('gmail', (path) => {
    if (path === '/drafts/send') {
      sends++
      return new Response('accepted, but not JSON')
    }
    if (path.startsWith('/drafts/d?'))
      return Response.json({
        message: { id: 'v1', threadId: 't', labelIds: ['DRAFT'], raw: rawDraft, payload: { headers: from } },
      })
    return new Response(null, { status: 404 })
  })
  const from = [{ name: 'From', value: input.from }]
  const rawDraft = Buffer.from('From: ' + input.from + '\r\nTo: person@example.com\r\n\r\nHi').toString(
    'base64url',
  )
  assert.equal((await box.send('d', 'v1', 'key')).state, 'checking')
  assert.equal((await box.send('d', 'v1', 'key')).state, 'checking')
  await assert.rejects(box.send('d', 'v1', 'another key'), /Already submitted/)
  assert.equal(sends, 1)
  assert.equal(db.pending(a).length, 1)
})

test('an expired token is renewed for a read, and never repeats a write', async () => {
  const seen: string[] = []
  const { box } = fake('gmail', (path, init) => {
    if (path === '/token') return Response.json({ access_token: 'fresh', expires_in: 3600 })
    seen.push((init.method ?? 'GET') + ' ' + path.split('?')[0])
    return new Response(null, { status: 401 })
  })
  await assert.rejects(box.open('m'), /Reconnect/)
  assert.deepEqual(seen, ['GET /messages/m', 'GET /messages/m'])
  seen.length = 0
  await assert.rejects(box.drafts.save(input))
  assert.deepEqual(seen, ['POST /drafts'])
})

test('a background sync asks first whether the owner of the account still exists', async () => {
  const { mail, people, one, calls } = fake('gmail', () => new Response(null, { status: 500 }))
  const { poll } = backgroundSync(mail, people)
  people.away = true
  await poll()
  assert.equal(calls.length, 0)
  people.away = false
  await poll()
  assert.equal(calls.length, 1)
  people.remove(one.id)
  await poll()
  assert.equal(calls.length, 1)
})

const allowedTag =
  /^<(\/?(p|div|br|b|i|strong|em|ul|ol|li|blockquote|span|hr|table|tbody|thead|tr|td|th|h[1-4]|code|pre|u|s)( \/)?|\/a|a( (href="(https?:|mailto:)[^"]*"|target="_blank"|rel="noopener noreferrer nofollow"))*|img( (alt="[^"]*"|src="cid:[\w.@+-]+"))+ \/)>$/
test('hostile HTML comes out as plain formatting, whatever it tries', () => {
  for (const html of [
    '<svg onload=alert(1)><script>alert(1)</script></svg>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<iframe src="https://tracker.example" srcdoc="<script>alert(1)</script>"></iframe>',
    '<object data="x.swf"></object><embed src="x"><video src="https://tracker.example"></video>',
    '<base href="https://evil.example"><meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<link rel="stylesheet" href="https://tracker.example/x.css"><style>@import "https://tracker.example"</style>',
    '<img src="https://tracker.example/pixel" srcset="https://tracker.example/2x 2x" alt="x">',
    '<img src="cid:ok" onerror="alert(1)" srcset="https://tracker.example/2x 2x">',
    '<a href="JaVaScRiPt:alert(1)">x</a><a href="java&#10;script:alert(1)">x</a><a href="data:text/html,x">x</a>',
    '<a href="https://ok.example" target="_self" onclick="alert(1)" ping="https://tracker.example">x</a>',
    '<a href="//tracker.example">x</a><form action="https://evil.example"><button>Sign in</button></form>',
    '<div style="background:url(https://tracker.example)" class="snack" id="root" background="https://t.example">x</div>',
    '<scr<script>ipt>alert(1)</scr</script>ipt><p title="</p><script>alert(1)</script>">x</p>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript><template><img src=x></template>',
  ])
    for (const tag of safe(html).match(/<[^>]*>/g) ?? []) assert.match(tag, allowedTag, html)
  assert.equal(
    safe('<p><b>Hi</b> <a href="https://ok.example">x</a><img src="cid:a" alt="b"></p>'),
    '<p><b>Hi</b> <a href="https://ok.example" target="_blank" rel="noopener noreferrer nofollow">x</a><img src="cid:a" alt="b" /></p>',
  )
})

test('the page may run only its own script and load nothing from elsewhere', async () => {
  const { app, one } = setup()
  const res = await app.request(origin + '/', { headers: { cookie: one.cookie } })
  const policy = must(res.headers.get('content-security-policy')).split('; ')
  assert.ok(policy.includes("default-src 'self'"))
  assert.ok(policy.includes('img-src data: blob:'))
  assert.ok(policy.includes("frame-ancestors 'none'"))
  assert.ok(!policy.some((p) => p.startsWith('script-src')))
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('a database of the first release still opens, reads and takes changes', () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-mail-')),
    path = join(folder, 'mail.sqlite')
  copyFileSync('tests/fixtures/first-database.db', path)
  try {
    const db = new Store(path, key),
      live = db.account('me', 'live'),
      demo = db.account('me', 'demo')
    assert.equal(live.grant?.refresh, 'mock-refresh')
    assert.deepEqual(live.checkpoints, { history: '100', complete: '1' })
    assert.equal(db.list(live)[0]?.subject, 'Kept summary')
    assert.equal(db.get(demo, 'd1').text, 'Body')
    assert.equal(db.pending(live)[0]?.messageId, 's9')
    db.insert({ ...live, id: 'new' })
    db.put(live, { ...must(db.list(live)[0]), id: 'm2', accountId: 'live' })
    db.reserve(live, { id: 'k2', draftId: 'd2', revision: 'r2', state: 'checking' })
    db.save({ ...live, name: 'Renamed' })
    assert.equal(db.list(live).length, 2)
    db.remove(live)
    assert.deepEqual(db.list(live), [])
    db.close()
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('reconnecting a mailbox keeps its new access while a sync with the old one still runs', async () => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  const { mail, box, db, a, app, one } = fake('gmail', async (path) => {
    if (path === '/token')
      return Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 })
    if (path === '/oauth2/v2/userinfo') return Response.json({ id: grant.subject, email: input.from })
    await held
    return new Response(null, { status: 500 })
  })
  const running = box.sync().catch(() => {})
  const root = await app.request(origin + '/', { headers: { cookie: one.cookie } })
  const cookie = one.cookie + '; ' + must(root.headers.get('set-cookie')).split(';')[0]
  const connect = await app.request(origin + '/api/connect', post({ provider: 'gmail' }, { cookie }))
  const state = new URL(((await connect.json()) as { url: string }).url).searchParams.get('state')
  const callback = app.request(origin + '/oauth/gmail?code=ok&state=' + state, { headers: { cookie } })
  setTimeout(release, 50)
  assert.match(must((await callback).headers.get('location')), /connected=1/)
  await running
  await Promise.all(mail.locks.values())
  assert.equal(db.account(one.id, a.id).grant?.refresh, 'new-refresh')
  assert.equal(db.accounts(one.id).length, 1)
})
