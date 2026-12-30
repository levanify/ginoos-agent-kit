import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { fake, input, key, setup, grant, must } from './helpers.ts'
import { Store, newAccount } from '../src/store.ts'
import { safe, mime, readMime } from '../src/content.ts'
import type { Action } from '../src/sdk.ts'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
test('database reopens, seals sensitive data and fails closed with wrong key', () => {
  const root = mkdtempSync(resolve('.test-db-')),
    path = root + '/test.sqlite'
  try {
    const db = new Store(path, key),
      a = newAccount('one', 'gmail', input.from, grant)
    db.insert(a)
    db.close()
    for (const sensitive of [input.from, grant.refresh, grant.access])
      assert.equal(readFileSync(path).includes(sensitive), false)
    assert.throws(() => new Store(path, Buffer.alloc(32, 1)))
    const reopened = new Store(path, key)
    assert.deepEqual(reopened.account('one', a.id), a)
    reopened.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('mail and cursors cannot cross accounts or users', async (t) => {
  const { a, b, db, one, two, box } = setup()
  await assert.rejects(box.open(must(db.list(b)[0]).id), /unavailable/)
  const q = { limit: 3, folder: 'inbox' as const }
  const first = db.search(one.id, q)
  assert.equal(first.items.length, 3)
  assert.throws(() => db.search(two.id, { ...q, cursor: first.next }), /search changed/)
  assert.throws(() => db.search(one.id, { ...q, cursor: first.next, q: 'changed' }), /search changed/)
  // A list stays open for hours, and the page asks for it again every half minute.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 86400000 })
  assert.equal(db.search(one.id, { ...q, cursor: first.next }).items.length, 3)
  t.mock.timers.reset()
  const ids = new Set(first.items.map((m) => m.id))
  let cursor = first.next
  while (cursor) {
    const page = db.search(one.id, { ...q, cursor })
    for (const m of page.items) ids.add(m.id)
    cursor = page.next
  }
  assert.equal(ids.size, first.total)
  assert.equal(db.search(one.id, { accountId: a.id, from: 'MAYA', files: true }).items.length, 1)
  assert.equal(db.search(one.id, { after: Date.now() + 5000 }).items.length, 0)
})
test('thread, star, read, archive, trash, restore and bulk partial results preserve account and labels', async () => {
  const { a, box, db, one } = setup()
  const m = must(db.search(one.id, { accountId: a.id, folder: 'inbox' }).items[0])
  assert.equal((await box.thread(m.thread)).length, 2)
  const update = (action: Action) => box.update([m.id, 'absent'], action)
  const result = await update({ type: 'read', value: false })
  assert.equal(result.length, 2)
  assert.ok(result[1]?.error)
  await update({ type: 'star', value: false })
  await update({ type: 'tag', id: 'Finance', value: true })
  await update({ type: 'archive' })
  const row = db.get(a, m.id)
  assert.equal(row.folder, 'archive')
  assert.ok(row.unread)
  assert.ok(!row.starred)
  assert.deepEqual(row.tags, ['Team', 'Finance'])
  assert.ok(row.files[0]?.data)
  await update({ type: 'trash' })
  await update({ type: 'restore' })
  assert.equal(db.get(a, m.id).folder, 'inbox')
})
test('draft conflict, idempotent concurrent submission, and access revocation', async () => {
  const { a, b, db, one, box } = setup()
  const first = await box.drafts.save(input),
    draftId = must(first.draftId)
  const next = await box.drafts.save({ ...input, draftId, revision: first.revision, text: 'Latest' })
  await assert.rejects(box.drafts.save({ ...input, draftId, revision: first.revision }), /changed elsewhere/)
  await assert.rejects(box.drafts.discard(draftId, first.revision), /changed elsewhere/)
  const key = randomUUID()
  const send = () => box.send(draftId, next.revision, key)
  const [sent, again] = await Promise.all([send(), send()])
  assert.deepEqual(sent, again)
  assert.equal(sent.state, 'sent')
  const messageId = must(sent.messageId)
  assert.equal(db.get(a, messageId).text, 'Latest')
  await assert.rejects(box.send(draftId, next.revision, 'another'))
  await assert.rejects(box.send(draftId, first.revision, key), /key was already used/)
  assert.equal(db.search(one.id, { subject: 'Lunch' }).total, 1)
  assert.deepEqual(await box.status(key), sent)
  await box.disconnect()
  assert.deepEqual(db.list(a), [])
  assert.equal(db.submission(a, key), undefined)
  await assert.rejects(box.open(messageId), /unavailable/)
  assert.ok(db.list(b).length)
})
test('draft input rejects mailbox switch, header injection, invalid attachment and empty send', async () => {
  const { box, b } = setup(),
    { save, discard } = box.drafts
  await assert.rejects(save({ ...input, from: b.email }), /verified sender/)
  await assert.rejects(save({ ...input, subject: 'Header\r\nBcc: a@example.org' }))
  await assert.rejects(
    save({ ...input, files: [{ type: 'text/plain', name: 'ff', size: 4, data: 'QQ==' }] }),
    /Invalid attachment/,
  )
  const d = await save({ ...input, to: [] })
  await assert.rejects(box.send(must(d.draftId), d.revision, 'test'), /recipient/)
  await discard(must(d.draftId), d.revision)
  await assert.rejects(box.open(d.id), /unavailable/)
})
test('HTML allowlist removes external requests, scripts, forms, styles and active URLs', () => {
  const html = safe(
    '<form><input></form><style>body{display:none}</style><script>ignored</script><img src="https://example.org/t" onerror="bad()"><a href="javascript:alert(1)">Test</a><img src="cid:photo"><a href="https://example.org">safe</a><b style="color:red">Ok</b>',
  )
  assert.doesNotMatch(html, /javascript:|onerror|ignored|form|style|\/t"/)
  assert.match(html, /cid:photo/)
  assert.match(html, /noopener/)
  assert.match(html, /<b>Ok<\/b>/)
})
test('MIME round-trip preserves hidden recipients, Unicode, reply references and duplicate file names', async () => {
  const { a, db } = setup(),
    parent = must(db.list(a)[0])
  const f = { name: 'agenda.txt', type: 'text/plain', size: 1, data: 'QQ==' }
  const raw = await mime(
    {
      ...input,
      kind: 'reply',
      subject: 'Café — 会議',
      files: [f, { ...f, data: 'Qg==' }],
      bcc: ['blind@example.org'],
      html: '<b>Hi</b>',
    },
    { ...parent, internetId: '<parent@example.org>', references: ['<root@example.org>'] },
  )
  const result = await readMime(raw)
  assert.equal(result.subject, 'Café — 会議')
  assert.equal(result.bcc[0]?.email, 'blind@example.org')
  assert.deepEqual(result.references, ['<root@example.org>', '<parent@example.org>'])
  assert.deepEqual(
    result.files.map((x) => x.data),
    ['QQ==', 'Qg=='],
  )
  assert.match(result.html, /<b>Hi/)
})
test('undo skips an item that moved in another client', async () => {
  const { box, a, db } = setup()
  const m = must(db.list(a).find((m) => m.folder === 'inbox'))
  const mutate = (action: Action) => box.update([m.id], action)
  await mutate({ type: 'archive' })
  await mutate({ type: 'trash' })
  const outcome = await mutate({ type: 'undo', folder: 'archive' })
  assert.match(outcome[0]?.error ?? '', /moved elsewhere/)
  assert.equal(db.get(a, m.id).folder, 'trash')
})
test('account operation queue keeps edits serialized and other accounts responsive', async () => {
  const { a, b, mail } = setup()
  const log: string[] = []
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  const one = mail.serial(a.id, async () => {
    log.push('first')
    await gate
    log.push('released')
  })
  const two = mail.serial(a.id, async () => {
    log.push('second')
  })
  await mail.serial(b.id, async () => {
    log.push('other')
  })
  release()
  await Promise.all([one, two])
  assert.deepEqual(log, ['first', 'other', 'released', 'second'])
  assert.equal(mail.locks.size, 0)
})
for (const provider of ['gmail', 'outlook'] as const)
  test(provider + ': a mailbox that got a new address sends from it, in capitals or not', async () => {
    const raw = await mime({ ...input, from: 'New.Name@Example.com' })
    const google = { id: 'v', threadId: 't', labelIds: ['DRAFT'], raw }
    const row = {
      id: 'd',
      changeKey: 'v',
      isDraft: true,
      from: { emailAddress: { address: 'New.Name@Example.com' } },
    }
    const recipients = [{ emailAddress: { address: 'person@example.com' } }]
    const { mail, db, a, one, box, calls } = fake(provider, (path, init) => {
      if (path === '/drafts/send' || path.endsWith('/send')) return Response.json({ id: 'sent' })
      if (path === '/settings/sendAs')
        return Response.json({
          sendAs: [{ sendAsEmail: 'team@example.com', verificationStatus: 'accepted' }],
        })
      if (path === '/drafts' || (path === '/messages' && init.method === 'POST'))
        return Response.json({ id: 'd' })
      if (path.startsWith('/drafts/d'))
        return Response.json({
          message: { ...google, payload: { headers: [{ name: 'From', value: 'New.Name@Example.com' }] } },
        })
      if (path.startsWith('/messages/d')) return Response.json({ ...row, toRecipients: recipients })
      return Response.json({ value: [], historyId: '1', id: path })
    })
    await box.sync()
    const others = provider === 'gmail' ? ['team@example.com'] : []
    await mail.attach(one.id, provider, 'new.name@example.com', grant)
    assert.deepEqual(db.account(one.id, a.id).aliases, ['new.name@example.com', ...others])
    // The provider is asked again at once, and not an hour after it was last asked.
    const before = calls.length
    await box.sync()
    assert.ok(calls.slice(before).some((c) => /sendAs|^\/mailFolders\/inbox\?/.test(c.path)))
    const save = (from: string) => box.drafts.save({ ...input, from })
    await assert.rejects(save(input.from), /verified sender/)
    await save('new.name@example.com')
    const saved = await save('New.Name@Example.com')
    assert.equal((await box.send('d', saved.revision, 'k')).state, 'submitted')
    if (provider === 'gmail') {
      await mail.attach(one.id, provider, 'team@example.com', grant)
      assert.deepEqual(db.account(one.id, a.id).aliases, ['team@example.com'])
      await mail.attach(one.id, provider, 'new.name@example.com', grant)
    }
    // An account from before this was repaired has the address, and not the sender.
    db.change(db.account(one.id, a.id), { aliases: [input.from], checkpoints: {} })
    await box.sync()
    assert.deepEqual(db.account(one.id, a.id).aliases, ['new.name@example.com', ...others])
  })
const reply = { id: 'old', thread: 'T', references: ['<first@example.org>', '<orig@example.org>'] }
test('Gmail: a copy of a draft stays in its conversation', async () => {
  for (const copyOf of [reply, { ...reply, references: [] }]) {
    const { box, calls } = fake('gmail', (_path, init) => {
      if (init.method === 'POST') return Response.json({ id: 'copy' })
      const { raw } = JSON.parse(String(must(calls.find((c) => c.path === '/drafts')).init.body)).message
      return Response.json({ message: { id: 'v', threadId: 'T', labelIds: ['DRAFT'], raw } })
    })
    const saved = await box.drafts.save({ ...input, copyOf })
    const sent = JSON.parse(String(must(calls[0]).init.body)).message
    // Only a message that answers another one belongs to a conversation.
    assert.equal(sent.threadId, copyOf.references.length ? 'T' : undefined)
    assert.deepEqual(saved.references, copyOf.references)
    assert.match(
      Buffer.from(sent.raw, 'base64url').toString(),
      copyOf.references.length ? /^In-Reply-To: <orig@example.org>/m : /^Subject: Lunch/m,
    )
  }
})
test('Outlook: a copy of a draft answers the last message of its conversation', async () => {
  const row = (id: string, day: number, more = {}) => ({
    id,
    conversationId: 'T',
    changeKey: 'k',
    isDraft: false,
    parentFolderId: 'i',
    receivedDateTime: '2026-12-0' + day + 'T10:00:00Z',
    ...more,
  })
  const draft = row('old', 9, { isDraft: true })
  const conversations = {
    'answers/last': [draft, row('last', 3), row('first', 1)],
    // The draft may have become this message, when its send was unclear.
    'answers/first': [row('first', 1), row('old', 9)],
    '': [draft],
  }
  for (const [answers, value] of Object.entries(conversations)) {
    const { box, calls } = fake('outlook', (path, init) => {
      if (path.startsWith('/messages?')) return Response.json({ value })
      if (init.method === 'POST') return Response.json({ id: 'copy' })
      return Response.json(row('copy', 9, { isDraft: true }))
    })
    await box.drafts.save({ ...input, copyOf: reply })
    const made = calls.filter((c) => c.init.method === 'POST').map((c) => c.path)
    assert.deepEqual(made, [answers ? '/messages/' + answers.slice(8) + '/createReply' : '/messages'])
  }
})
test('after a restart a refused draft can be sent again, and one that may have been sent cannot', () => {
  const root = mkdtempSync(resolve('.test-db-')),
    path = root + '/test.sqlite'
  try {
    const db = new Store(path, key),
      a = newAccount('one', 'gmail', input.from, grant),
      b = newAccount('two', 'gmail', input.from, grant),
      c = newAccount('one', 'gmail', input.from, { ...grant, subject: 'other' })
    for (const x of [a, b, c]) db.insert(x)
    const send = (draftId: string, id = draftId) => ({
      id,
      draftId,
      revision: 'v',
      state: 'checking' as const,
    })
    for (const id of ['refused', 'unclear']) db.reserve(a, send(id))
    db.record(a, { ...send('refused'), state: 'rejected' })
    db.close()
    const again = new Store(path, key)
    again.reserve(a, send('refused', 'k'))
    assert.throws(() => again.reserve(a, send('unclear', 'k2')), { code: 'duplicate' })
    // The same mailbox of somebody else holds the same draft. Another mailbox may have one with the same id.
    assert.throws(() => again.reserve(b, send('unclear')), { code: 'duplicate' })
    again.reserve(c, send('unclear'))
    again.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('programs that start on a new database at the same moment all open it', async (t) => {
  const opener = `
    const { workerData } = require('node:worker_threads')
    import(workerData.store).then(({ Store }) => {
      const gate = new Int32Array(workerData.gate)
      Atomics.add(gate, 0, 1)
      while (Atomics.load(gate, 0) < workerData.count);
      new Store(workerData.path, Buffer.alloc(32, 1)).close()
    })`
  const count = 4
  const root = mkdtempSync(resolve('.test-db-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (let round = 0; round < 20; round++) {
    const workerData = {
      store: new URL('../src/store.ts', import.meta.url).href,
      path: `${root}/${round}.sqlite`,
      gate: new SharedArrayBuffer(4),
      count,
    }
    // A thread that fails rejects here with its error.
    await Promise.all(
      Array.from({ length: count }, () => once(new Worker(opener, { eval: true, workerData }), 'exit')),
    )
  }
})
