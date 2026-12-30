import test from 'node:test'
import assert from 'node:assert/strict'
import { Authorization } from '../src/auth.ts'
import { client, origin, grant, input, fake } from './helpers.ts'
import { mime, readMime } from '../src/content.ts'
import { Gmail } from '../src/gmail.ts'
import { Graph } from '../src/graph.ts'
const json = Response.json.bind(Response)
const status = (n: number) => new Response(null, { status: n })
for (const p of ['gmail', 'outlook'] as const) {
  test(p + ' OAuth binds state, provider, browser, PKCE, recipient identity and rejects replay', async () => {
    const auth = new Authorization({
      origin,
      clients: { [p]: client },
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          const params = init.body as URLSearchParams
          assert.ok(params.get('code_verifier')!.length >= 43)
          assert.equal(params.get('redirect_uri'), origin + '/oauth/' + p)
          return json({ access_token: 'access', refresh_token: 'refresh', expires_in: 600 })
        }
        return json({ id: 'hello', email: input.from })
      },
    })
    const start = async () => {
      const url = new URL((await auth.begin('one', p, 'browser')).url)
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
      return new URL(origin + '/oauth/' + p + '?code=ok&state=' + url.searchParams.get('state'))
    }
    const url = await start()
    assert.equal((await auth.finish('one', p, 'browser', url)).grant.subject, 'hello')
    await assert.rejects(auth.finish('one', p, 'browser', url))
    await assert.rejects(auth.finish('wrong', p, 'browser', await start()))
    await assert.rejects(auth.finish('one', p, 'wrong', await start()))
    await assert.rejects(auth.finish('one', p === 'gmail' ? 'outlook' : 'gmail', 'browser', await start()))
    const denied = await start()
    denied.searchParams.delete('code')
    denied.searchParams.set('error', 'access_denied')
    await assert.rejects(auth.finish('one', p, 'browser', denied))
  })
}
test('rotated refresh grant saved, origin checks, authorization failures and quota backoff', async () => {
  const { a, api, db, calls, mail } = fake('gmail', (path, init) => {
    if (path === '/token') return json({ access_token: 'new', refresh_token: 'rotated', expires_in: 3600 })
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer new')
    return new Response(null, { status: 429, headers: { 'retry-after': '30' } })
  })
  a.grant = { ...grant, expires: 0 }
  await assert.rejects(api.request('https://elsewhere.example/messages'), /continuation/)
  assert.equal(calls.length, 0)
  await assert.rejects(api.metadata('id'), /limit/)
  const after = db.account(a.owner, a.id)
  assert.equal(after.grant?.refresh, 'rotated')
  assert.ok(after.backoff! > Date.now() + 25000)
  await assert.rejects(mail.sync(after), /cooldown/)
  assert.throws(
    () => mail.attach('one', 'gmail', input.from, { ...grant, subject: 'different' }, a.id),
    /original mailbox/,
  )
  const auth = new Authorization({
    origin,
    clients: { outlook: client },
    fetch: async () => json({ scope: 'User.Read Mail.ReadWrite', access_token: 'token' }),
  })
  await assert.rejects(auth.exchange('outlook', {}), /Reconnect/)
})
const googleRow = (id: string, labels = ['INBOX', 'UNREAD', 'custom']) => ({
  id,
  threadId: 't',
  labelIds: labels,
  internalDate: '12345',
  snippet: 'snippet',
  payload: {
    headers: [
      { name: 'From', value: 'Maya <maya@example.com>' },
      { name: 'To', value: input.from },
      { name: 'Subject', value: 'Subject' },
    ],
  },
})
test('Gmail history page replay, removal, aliases, expired checkpoint and rebuild', async () => {
  let mode = 'start'
  const { run, a, db } = fake('gmail', (path) => {
    if (path === '/labels') return json({ labels: [{ id: 'custom', name: 'Projects', type: 'user' }] })
    if (path === '/profile') return json({ historyId: '100' })
    if (path === '/settings/sendAs')
      return json({
        sendAs: [
          { sendAsEmail: 'approved@example.com', verificationStatus: 'accepted' },
          { sendAsEmail: 'pending@example.com', verificationStatus: 'pending' },
        ],
      })
    if (path.startsWith('/history')) {
      if (mode === 'expired') return status(404)
      if (mode === 'change')
        return path.endsWith('more')
          ? json({ historyId: '102', history: [{ messages: [{ id: '2' }] }] })
          : json({
              historyId: '101',
              history: [{ messages: [{ id: '1' }, { id: '1' }] }],
              nextPageToken: 'more',
            })
      return json({ historyId: '100' })
    }
    if (path.startsWith('/messages?')) return json({ messages: [{ id: '1' }] })
    if (path.startsWith('/messages/1')) return mode === 'change' ? status(404) : json(googleRow('1'))
    if (path.startsWith('/messages/2')) return json(googleRow('2'))
    throw Error(path)
  })
  await run('sync', {})
  assert.equal(db.list(a)[0].from.email, 'maya@example.com')
  assert.deepEqual(db.account(a.owner, a.id).aliases, [input.from, 'approved@example.com'])
  mode = 'change'
  await run('sync', {})
  assert.equal(db.account(a.owner, a.id).checkpoints.history, '102')
  assert.deepEqual(
    db.list(a).map((x) => x.id),
    ['2'],
  )
  mode = 'expired'
  await run('sync', {})
  assert.ok(db.account(a.owner, a.id).partial)
  mode = 'start'
  await run('sync', {})
  assert.deepEqual(
    db.list(a).map((x) => x.id),
    ['1'],
  )
})
test('Gmail creates native threaded drafts, updates contained message IDs and sends only once', async () => {
  const parentRaw = await mime({ ...input, from: 'sender@example.com', to: [input.from] })
  let raw = '',
    version = 0,
    sends = 0
  const { a, db, run } = fake('gmail', (path, init) => {
    if (path === '/messages/p?format=raw') return json({ ...googleRow('p'), raw: parentRaw })
    if (path === '/drafts' || init.method === 'PUT') {
      const request = JSON.parse(String(init.body))
      assert.equal(request.message.threadId, 't')
      raw = request.message.raw
      version++
      return json({ id: 'd' })
    }
    if (path === '/drafts/d?format=raw')
      return json({ id: 'd', message: { ...googleRow('v' + version, ['DRAFT']), raw } })
    if (path === '/drafts/send') {
      sends++
      return json({ id: 'sent' })
    }
    if (path === '/messages/sent?format=metadata') return json(googleRow('sent', ['SENT']))
    throw Error(path)
  })
  const d = await run('draft', { ...input, kind: 'reply', parent: 'p' })
  assert.equal(d.draftId, 'd')
  assert.equal((await readMime(raw)).references[0], (await readMime(parentRaw)).internetId)
  const next = await run('draft', { ...input, draftId: 'd', revision: d.revision, text: 'Latest' })
  assert.equal(next.id, 'v2')
  assert.throws(() => db.get(a, d.id))
  await assert.rejects(run('send', { draftId: 'd', revision: 'v1', key: 'wrong' }), /changed/)
  const send = { draftId: 'd', revision: next.revision, key: 'first' }
  assert.equal((await run('send', send)).state, 'sent')
  await run('send', send)
  assert.equal(sends, 1)
  assert.equal(db.get(a, 'sent').folder, 'sent')
})
test('Gmail archive is label removal and retains independent tags', async () => {
  const { api } = fake('gmail', (path, init) => {
    if (path.endsWith('modify')) {
      assert.deepEqual(JSON.parse(String(init.body)), { addLabelIds: [], removeLabelIds: ['INBOX'] })
      return json({})
    }
    return json(googleRow('1', ['custom', 'UNREAD']))
  })
  const row = await api.update((api as Gmail).summary(googleRow('1')), { type: 'archive' })
  assert.equal(row.folder, 'archive')
  assert.ok(row.tags.includes('custom'))
  assert.ok(row.unread)
})
const graphRow = (props: Record<string, any> = {}) => ({
  id: 'fixed',
  changeKey: 'rev',
  conversationId: 'conv',
  from: { emailAddress: { address: input.from } },
  toRecipients: [{ emailAddress: { address: input.to[0] } }],
  subject: 'Hello',
  body: { contentType: 'html', content: '<p>Hi</p>' },
  receivedDateTime: new Date().toISOString(),
  isDraft: true,
  parentFolderId: 'draft',
  ...props,
})
test('Graph createReplyAll prepares a provider draft, preserves recipients and surfaces conflict on patch', async () => {
  let failed = false
  const { run, calls } = fake('outlook', (path, init) => {
    assert.match((init.headers as any).Prefer, /ImmutableId/)
    if (path.startsWith('/messages/parent?')) return json(graphRow({ id: 'parent', isDraft: false }))
    if (path.endsWith('/createReplyAll')) return json({ id: 'fixed' })
    if (init.method === 'PATCH') {
      assert.equal((init.headers as any)['If-Match'], 'W/"rev"')
      assert.equal(JSON.parse(String(init.body)).toRecipients[0].emailAddress.address, input.to[0])
      return failed ? status(412) : json(graphRow())
    }
    if (path.startsWith('/messages/fixed?')) return json(graphRow())
    throw Error(path)
  })
  const d = await run('draft', { ...input, kind: 'replyAll', parent: 'parent' })
  assert.equal(d.id, 'fixed')
  failed = true
  await assert.rejects(run('draft', { ...input, draftId: 'fixed', revision: 'rev' }), /Changed elsewhere/)
  assert.equal(calls.filter((c) => c.init.method === 'DELETE').length, 0)
})
for (const outcome of ['accepted', 'timeout', 'rejected']) {
  test('Graph ' + outcome + ' never repeats an ambiguous send and reconciles independently', async () => {
    let sends = 0,
      visible = false
    const { run, a, db } = fake('outlook', (path, init) => {
      if (path === '/messages/fixed/send') {
        sends++
        if (outcome === 'timeout') throw Error('socket lost')
        return status(outcome === 'rejected' ? 400 : 202)
      }
      if (path.startsWith('/messages/fixed?')) {
        if (!sends) return json(graphRow())
        return visible ? json(graphRow({ isDraft: false, parentFolderId: 's' })) : status(404)
      }
      throw Error(path)
    })
    a.folders.s = 'sent'
    db.save(a)
    const args = { draftId: 'fixed', revision: 'rev', key: 'a' }
    const [x, y] = await Promise.all([run('send', args), run('send', args)])
    assert.equal(
      x.state,
      outcome === 'timeout' ? 'checking' : outcome === 'accepted' ? 'submitted' : 'rejected',
    )
    assert.deepEqual(x, y)
    visible = true
    const result = await run('status', args)
    assert.equal(result.state, outcome === 'rejected' ? 'rejected' : 'sent')
    assert.equal(sends, 1)
  })
}
test('Graph delta resumes paging, handles moves in either order and recovers expired folders', async () => {
  let phase = 0
  const next = (name: string) =>
    'https://graph.microsoft.com/v1.0/me/mailFolders/' + name + '/messages/delta?$deltatoken=' + phase
  const { a, db, api } = fake('outlook', (path, init) => {
    const f = path.split('/')[2]
    assert.match((init.headers as any).Prefer, /ImmutableId/)
    if (phase === 3 && f === 'a') return status(410)
    const live = phase === 1 ? 'b' : 'a',
      row =
        f === live
          ? graphRow({ isDraft: false, parentFolderId: f, categories: ['Work'] })
          : { id: 'fixed', '@removed': {} }
    return json({ value: [row], '@odata.deltaLink': next(f) })
  })
  a.folders = { a: 'inbox', b: 'archive' }
  a.checkpoints.settings = String(Date.now())
  for (phase = 0; phase < 3; phase++) {
    await api.sync()
    assert.equal(db.list(a).length, 1)
    assert.equal(db.get(a, 'fixed').folder, phase === 1 ? 'archive' : 'inbox')
    assert.ok(a.collections.some((c) => c.name === 'Work'))
  }
  await api.sync()
  assert.equal(a.checkpoints.a, undefined)
  assert.ok(a.partial)
})
test('Graph upload uses bounded ranges with no access token forwarded to upload URLs', async () => {
  const { api, calls } = fake('outlook', (path, init) => {
    if (path.includes('createUploadSession')) return json({ uploadUrl: 'https://outlook.office.com/upload' })
    assert.equal((init.headers as any).Authorization, undefined)
    return status(201)
  })
  const data = Buffer.alloc(3300000)
  await (api as Graph).upload('/messages/fixed', {
    name: 'sample',
    type: 'text/plain',
    size: data.length,
    data: data.toString('base64'),
  })
  assert.equal(calls.length, 3)
  assert.equal((calls[2].init.headers as any)['Content-Range'], 'bytes 3276800-3299999/3300000')
})
test('search-provider queries remote body text with account-specific syntax', async () => {
  for (const provider of ['gmail', 'outlook'] as const) {
    const { mail, a, calls } = fake(provider, (path) => {
      if (path.startsWith('/messages?'))
        return provider === 'gmail'
          ? json({ messages: [{ id: 'found' }], nextPageToken: 'more' })
          : json({ value: [graphRow({ id: 'found' })] })
      return json(googleRow('found'))
    })
    const page = await mail.find('one', 'needle & more', a.id)
    assert.equal(page.items[0].id, 'found')
    assert.equal(page.items[0].accountId, a.id)
    assert.match(calls[0].path, /needle%20%26%20more/)
    if (provider === 'gmail') assert.deepEqual(page.partial, [a.id])
  }
})
test('push leases renew, use per-subscription state, and stop on disconnect', async () => {
  const { renew, unsubscribe, graphWake, verifyPubSub } = await import('../src/notifications.ts')
  assert.equal(await verifyPubSub('', 'https://example.org', 'push@example.org'), false)
  for (const p of ['gmail', 'outlook'] as const) {
    const expires = Date.now() + 5 * 86400000
    const { mail, api, a, calls } = fake(p, (path, init) => {
      if (path.endsWith('stop') || init.method === 'DELETE') return status(204)
      return json({
        id: 'sub1',
        expiration: String(expires),
        expirationDateTime: new Date(expires).toISOString(),
      })
    })
    mail.auth.config.push = {
      google: { topic: 't', subscription: 's', serviceAccount: 'sa' },
      microsoft: true,
    }
    await renew(api)
    await renew(api)
    assert.equal(calls.length, 1)
    assert.ok(a.watch)
    if (p === 'outlook') {
      assert.deepEqual(graphWake([a], { subscriptionId: 'sub1', clientState: 'bad' }), [])
      assert.deepEqual(graphWake([a], { subscriptionId: 'sub1', clientState: a.watch.secret! }), [a])
    }
    a.watch.renew = 0
    await renew(api)
    assert.equal(calls[1].init.method, p === 'gmail' ? 'POST' : 'PATCH')
    await unsubscribe(api)
    assert.equal(calls[2].init.method, p === 'gmail' ? 'POST' : 'DELETE')
  }
})
