import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { input, key, setup, grant } from './helpers.ts'
import { Store, newAccount } from '../src/store.ts'
import { safe, mime, readMime } from '../src/content.ts'
import { MailError, type Detail } from '../src/sdk.ts'
import { resolve } from 'node:path'
test('database reopens, seals sensitive data and fails closed with wrong key', () => {
  const root = mkdtempSync(resolve('.test-db-')),
    path = root + '/test.sqlite'
  try {
    const db = new Store(path, key),
      a = newAccount('one', 'gmail', input.from, grant)
    db.insert(a)
    db.db.close()
    for (const sensitive of [input.from, grant.refresh, grant.access])
      assert.equal(readFileSync(path).includes(sensitive), false)
    assert.throws(() => new Store(path, Buffer.alloc(32, 1)))
    const reopened = new Store(path, key)
    assert.deepEqual(reopened.account('one', a.id), a)
    reopened.db.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('mail and cursors cannot cross accounts or users', async () => {
  const { a, b, db, mail, run } = setup()
  const item = db.list(b)[0]
  await assert.rejects(run('open', { messageId: item.id }), /unavailable/)
  await assert.rejects(mail.run('two', a.id, 'settings', { name: 'Other', signature: '' }), /unavailable/)
  await assert.rejects(mail.run('two', a.id, 'disconnect', {}), /unavailable/)
  const q = { limit: 3, folder: 'inbox' as const }
  const first = db.search('one', q)
  assert.equal(first.items.length, 3)
  assert.throws(() => db.search('two', { ...q, cursor: first.next }), /expired/)
  assert.throws(() => db.search('one', { ...q, cursor: first.next, q: 'changed' }), /expired/)
  const ids = new Set(first.items.map((m) => m.id))
  let cursor = first.next
  while (cursor) {
    const page = db.search('one', { ...q, cursor })
    page.items.forEach((m) => ids.add(m.id))
    cursor = page.next
  }
  assert.equal(ids.size, first.total)
  assert.equal(db.search('one', { accountId: a.id, from: 'MAYA', files: true }).items.length, 1)
  assert.equal(db.search('one', { after: Date.now() + 5000 }).items.length, 0)
})
test('thread, star, read, archive, trash, restore and bulk partial results preserve account and labels', async () => {
  const { a, run, db } = setup()
  const m = db.search('one', { accountId: a.id, folder: 'inbox' }).items[0]
  assert.equal((await run('thread', { thread: m.thread })).length, 2)
  const update = (action: any) => run('update', { ids: [m.id, 'absent'], action })
  const result = await update({ type: 'read', value: false })
  assert.equal(result.length, 2)
  assert.ok(result[1].error)
  await update({ type: 'star', value: false })
  await update({ type: 'tag', id: 'Finance', value: true })
  await update({ type: 'archive' })
  const row = db.get(a, m.id)
  assert.equal(row.folder, 'archive')
  assert.ok(row.unread)
  assert.ok(!row.starred)
  assert.deepEqual(row.tags, ['Team', 'Finance'])
  assert.ok(row.files[0].data)
  await update({ type: 'trash' })
  await update({ type: 'restore' })
  assert.equal(db.get(a, m.id).folder, 'inbox')
})
test('draft conflict, idempotent concurrent submission, and access revocation', async () => {
  const { a, b, db, run } = setup()
  const first = await run('draft', input)
  const next = await run('draft', {
    ...input,
    draftId: first.draftId,
    revision: first.revision,
    text: 'Latest',
  })
  await assert.rejects(
    run('draft', { ...input, draftId: first.draftId, revision: first.revision }),
    /changed elsewhere/,
  )
  await assert.rejects(run('discard', first), /changed elsewhere/)
  const payload = { draftId: next.draftId, revision: next.revision, key: randomUUID() }
  const [one, two] = await Promise.all([run('send', payload), run('send', payload)])
  assert.deepEqual(one, two)
  assert.equal(one.state, 'sent')
  assert.equal(db.get(a, one.messageId).text, 'Latest')
  await assert.rejects(run('send', { ...payload, key: 'another' }))
  assert.equal(db.search('one', { subject: 'Lunch' }).total, 1)
  assert.deepEqual(await run('status', payload), one)
  await run('disconnect', {})
  assert.deepEqual(db.list(a), [])
  assert.equal(db.submission(a, payload.key), undefined)
  await assert.rejects(run('open', { messageId: one.messageId }), /unavailable/)
  assert.ok(db.list(b).length)
})
test('draft input rejects mailbox switch, header injection, invalid attachment and empty send', async () => {
  const { run, b } = setup()
  await assert.rejects(run('draft', { ...input, from: b.email }), /verified sender/)
  await assert.rejects(run('draft', { ...input, subject: 'Header\r\nBcc: a@example.org' }))
  await assert.rejects(
    run('draft', { ...input, files: [{ type: 'text/plain', name: 'ff', size: 4, data: 'QQ==' }] }),
    /Invalid attachment/,
  )
  const d = await run('draft', { ...input, to: [] })
  await assert.rejects(run('send', { ...d, key: 'test' }), /recipient/)
  await run('discard', d)
  await assert.rejects(run('open', { messageId: d.id }))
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
    { internetId: '<parent@example.org>', references: ['<root@example.org>'] } as Detail,
  )
  const result = await readMime(raw)
  assert.equal(result.subject, 'Café — 会議')
  assert.equal(result.bcc[0].email, 'blind@example.org')
  assert.deepEqual(result.references, ['<root@example.org>', '<parent@example.org>'])
  assert.deepEqual(
    result.files.map((x) => x.data),
    ['QQ==', 'Qg=='],
  )
  assert.match(result.html, /<b>Hi/)
})
test('undo skips an item that moved in another client', async () => {
  const { run, a, db } = setup()
  const m = db.list(a).find((m) => m.folder === 'inbox')!
  const mutate = (action: any) => run('update', { ids: [m.id], action })
  await mutate({ type: 'archive' })
  await mutate({ type: 'trash' })
  const outcome = await mutate({ type: 'undo', folder: 'archive' })
  assert.match(outcome[0].error, /moved elsewhere/)
  assert.equal(db.get(a, m.id).folder, 'trash')
})
test('account operation queue keeps edits serialized and other accounts responsive', async () => {
  const { a, b, mail } = setup()
  const log: string[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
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
