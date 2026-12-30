import test from 'node:test'
import { strict as assert } from 'node:assert'
import { chromium, type Page } from 'playwright'
import { existsSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { once } from 'node:events'
import { appFor } from '../src/server.ts'
import { Service } from '../src/service.ts'
import { Store } from '../src/store.ts'
import { origin, key } from './helpers.ts'
import { createMail } from '../src/sdk.ts'
import { justMe } from '@agent-access/client'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const label = (p: Page, name: string) => p.getByLabel(name, { exact: true })
async function fixture(width: number, fn: (page: Page) => Promise<void>) {
  const db = new Store(':memory:', key)
  const app = appFor(new Service(db, { origin, clients: {} }))
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const address = server.address() as { port: number }
  const base = 'http://127.0.0.1:' + address.port
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  try {
    const errors: string[] = [],
      p = await browser.newPage({ viewport: { width, height: 860 } })
    p.setDefaultTimeout(4500)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(base) && !r.url().startsWith('blob:')) errors.push(r.url())
    })
    await p.goto(base)
    await p.locator('.hit').first().waitFor()
    await fn(p)
    assert.deepEqual(errors, [])
    assert.equal(await p.evaluate(() => document.body.scrollWidth), width)
  } finally {
    await browser.close()
    server.close()
    db.db.close()
  }
}
test('desktop reply, attachments, autosave, reopen, review, send and search Sent', async () => {
  await fixture(1360, async (p) => {
    await button(p, 'Reply').click()
    assert.equal(await label(p, 'To').inputValue(), 'maya.chen@example.org')
    await label(p, 'Message body').fill('Friday works. See you there!')
    await label(p, 'Attach files').setInputFiles({
      name: 'proposal.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Agenda'),
    })
    await p.getByText('Saved in demo', { exact: true }).waitFor()
    await button(p, 'Close composer').click()
    await p.locator('nav button').filter({ hasText: 'Drafts' }).click()
    await button(p, 'Edit draft').click()
    assert.match(await label(p, 'Message body').innerText(), /Friday works/)
    await button(p, 'Review').click()
    await p
      .locator('.review')
      .getByText(/proposal.txt/)
      .waitFor()
    await button(p, 'Send now').click()
    await p.getByText('Sent to demo Sent folder', { exact: true }).waitFor()
    await button(p, 'Sent').click()
    await p
      .locator('.letter')
      .getByText(/Friday works/)
      .or(p.locator('.letter').filter({ hasText: 'Friday works' }))
      .first()
      .waitFor()
    assert.equal(await p.locator('.subject').filter({ hasText: 'Re: A few' }).count(), 1)
    const download = p.waitForEvent('download')
    await p.locator('.attachments button').first().click()
    assert.equal((await download).suggestedFilename(), 'proposal.txt')
    await label(p, 'Search mail').fill('Friday works')
    await label(p, 'Search mail').press('Enter')
    await p.getByRole('heading', { name: 'Search results' }).waitFor()
    assert.equal(await p.locator('.row').count(), 1)
  })
})
test('mobile switches accounts, composes with Cc and Bcc and discards safely', async () => {
  await fixture(390, async (p) => {
    await button(p, 'Navigation').click()
    await button(p, 'Personal').click()
    await p.locator('.hit').filter({ hasText: 'Dinner' }).click()
    await p
      .locator('.context')
      .getByText(/alex@outlook.example/)
      .waitFor()
    await button(p, 'Forward').click()
    assert.match(await label(p, 'Message body').innerText(), /Forwarded message/)
    assert.match(await label(p, 'From').inputValue(), /outlook.example/)
    await label(p, 'To').fill('forward@example.com')
    await button(p, 'Cc / Bcc').click()
    await label(p, 'Bcc').fill('blind@example.com')
    await label(p, 'Cc').fill('other@example.com')
    await button(p, 'Review').click()
    await p.locator('.review').getByText('blind@example.com').waitFor()
    await button(p, 'Edit').click()
    p.once('dialog', (d) => d.accept())
    await button(p, 'Discard draft').click()
    await button(p, 'Back to list').click()
    await p.getByText('Draft discarded', { exact: true }).waitFor()
  })
})
test('keyboard triage, labels, bulk updates and filtered searching', async () => {
  await fixture(1180, async (p) => {
    await p.keyboard.press('j')
    await p.locator('.reader h2').filter({ hasText: 'Revised brand' }).waitFor()
    await button(p, 'Mark read').click()
    await button(p, 'Mark unread').waitFor()
    await button(p, 'Organize').click()
    await p.getByRole('dialog').getByText('Finance').click()
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
    await button(p, 'Finance').click()
    await p.locator('.row').filter({ hasText: 'Revised brand' }).waitFor()
    await p.keyboard.press('e')
    await button(p, 'Move to inbox').waitFor()
    await button(p, 'Move to inbox').click()
    await button(p, 'All accounts').click()
    await p.locator('.row').nth(3).waitFor()
    await p.locator('.row input').first().check()
    await p.locator('.row input').nth(1).check()
    await button(p, 'Archive selected').click()
    await p.getByText('Archived 2 messages').waitFor()
    await button(p, 'Undo').click()
    await p.getByText('Updated 2 messages').waitFor()
    await button(p, 'Search filters').click()
    await p.locator('input[name=from]').fill('Maya')
    await button(p, 'Search').click()
    await p.locator('.letter').filter({ hasText: 'Hi Alex' }).waitFor()
    await p.keyboard.press('c')
    await label(p, 'Subject').waitFor()
    await p.keyboard.press('Escape')
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
  })
})
test('SDK through HTTP uses cookie isolation, origin checks and redacts account internals', async () => {
  const db = new Store(':memory:', key)
  const app = appFor(new Service(db, { origin, clients: {} }))
  const sdk = () => {
    let cookie = ''
    return createMail({
      baseUrl: origin,
      fetch: async (url, opts) => {
        const res = await app.request(String(url), { ...opts, headers: { ...opts?.headers, cookie } })
        cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie
        return res
      },
    })
  }
  const first = sdk(),
    second = sdk()
  const overview = await first.overview()
  assert.equal(overview.accounts.length, 2)
  assert.ok(!('grant' in overview.accounts[0]))
  const m = (await first.search({ folder: 'inbox' })).items[0]
  await second.overview()
  await assert.rejects(second.account(m.accountId).open(m.id), /unavailable/)
  assert.equal((await first.account(m.accountId).open(m.id)).subject, m.subject)
  assert.equal((await app.request('/api/overview')).status, 403)
  assert.equal(
    (
      await app.request('/api/overview', {
        headers: { 'sec-fetch-site': 'cross-site', 'x-mail-client': '1' },
      })
    ).status,
    403,
  )
  db.db.close()
})
test('private mode requires sign-in and never seeds demo data', async () => {
  const db = new Store(':memory:', key)
  const people = justMe({
    origin,
    project: 'mail',
    ownerKey: 'long-test-key-not-real',
    scopes: [],
    resource: origin + '/mcp',
  })
  const app = appFor(new Service(db, { origin, clients: {} }), people)
  assert.equal(
    (await app.request(origin + '/api/overview', { headers: { 'x-mail-client': '1' } })).status,
    401,
  )
  const session = await app.request(origin + '/access/signin', {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ key: 'long-test-key-not-real' }),
  })
  const cookie = session.headers.get('set-cookie')!.split(';')[0]
  const info = await app.request(origin + '/api/overview', { headers: { 'x-mail-client': '1', cookie } })
  assert.equal(info.status, 200)
  assert.deepEqual(((await info.json()) as any).accounts, [])
  const denied = await app.request(origin + '/api/connect', {
    method: 'POST',
    headers: { 'x-mail-client': '1', origin: 'https://outside.example', cookie },
  })
  assert.equal(denied.status, 403)
  db.db.close()
})
test('native reply-all respects Reply-To, deduplicates, drops own addresses and keeps Bcc private', async () => {
  await fixture(1280, async (p) => {
    await p.locator('.sender').waitFor()
    const body = await p.locator('.sender').innerText()
    assert.match(body, /Maya/)
    await p.route('**/api/*/open', async (route) => {
      const response = await route.fetch()
      const d = await response.json()
      const person = (email: string) => ({ email })
      d.replyTo = [person('reply@example.com')]
      d.to = [person('alex@studiowest.example'), person('someone@example.org')]
      d.cc = [person('someone@example.org'), person('cc@example.com')]
      d.bcc = [person('private@example.org')]
      await route.fulfill({ response, json: d })
    })
    await p.locator('.hit').nth(1).click()
    await p.locator('.reader h2').filter({ hasText: 'Revised brand' }).waitFor()
    await button(p, 'Reply all').click()
    assert.equal(await label(p, 'To').inputValue(), 'reply@example.com, someone@example.org')
    assert.equal(await label(p, 'Cc').inputValue(), 'cc@example.com')
    assert.equal(await label(p, 'Bcc').inputValue(), '')
  })
})
test('browser rendering blocks external images, forms, CSS and scripts while displaying a safe inline attachment', async () => {
  await fixture(1280, async (p) => {
    const cookie = (await p.context().cookies())[0].value
    const api = createMail({
      baseUrl: new URL(p.url()).origin,
      fetch: (url, opts) =>
        fetch(url, { ...opts, headers: { ...opts?.headers, cookie: 'mailBrowser=' + cookie } }),
    })
    const account = (await api.overview()).accounts[0]
    const data =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    await api.account(account.id).drafts.save({
      from: account.email,
      kind: 'new',
      to: [],
      cc: [],
      bcc: [],
      subject: 'Safe render',
      text: 'Test',
      html: '<img src="https://tracker.example/hello"><img src="cid:pixel"><b style="background:url(https://tracker.example/2)">Hello</b><form>bad</form><script>throw Error("unexpected")</script>',
      files: [
        {
          type: 'image/png',
          name: 'logo.png',
          cid: 'pixel',
          size: Buffer.from(data, 'base64').length,
          data,
        },
      ],
    })
    await p.locator('nav button').filter({ hasText: 'Drafts' }).click()
    await p.locator('.letter img').waitFor()
    assert.equal(await p.locator('.letter img').count(), 1)
    assert.ok((await p.locator('.letter img').getAttribute('src'))?.startsWith('data:image/png'))
    assert.equal(await p.locator('.letter script,.letter form,.letter [style]').count(), 0)
  })
})
test('private OAuth callback binds only the signed-in session and starts a real adapter sync with a simulated Gmail API', async () => {
  const db = new Store(':memory:', key)
  const people = justMe({
    origin,
    project: 'mail',
    ownerKey: 'private-owner-example',
    scopes: [],
    resource: origin + '/mcp',
  })
  const service = new Service(db, {
    origin,
    clients: { gmail: { id: 'example-client', secret: 'example-secret' } },
    fetch: async (url) => {
      const path = new URL(String(url)).pathname
      if (path === '/token')
        return Response.json({ access_token: 'mock-token', refresh_token: 'private-value', expires_in: 3600 })
      if (path.endsWith('/userinfo')) return Response.json({ id: '123', email: 'first@example.org' })
      if (path.endsWith('/history') || path.endsWith('/profile')) return Response.json({ historyId: '5' })
      if (path.endsWith('/labels')) return Response.json({ labels: [] })
      if (path.endsWith('/sendAs')) return Response.json({ sendAs: [] })
      if (path.endsWith('/messages')) return Response.json({ messages: [{ id: 'hello' }] })
      if (path.endsWith('/messages/hello'))
        return Response.json({
          id: 'hello',
          threadId: 'thread',
          internalDate: '1234567890000',
          labelIds: ['INBOX'],
          payload: { headers: [{ name: 'subject', value: 'Signed-in sync' }] },
        })
      throw Error('Unknown route ' + path)
    },
  })
  const app = appFor(service, people)
  const session = await app.request(origin + '/access/signin', {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ key: 'private-owner-example' }),
  })
  const owner = session.headers.get('set-cookie')!.split(';')[0]
  const root = await app.request(origin + '/', { headers: { cookie: owner } })
  const cookie = owner + '; ' + root.headers.get('set-cookie')!.split(';')[0]
  const headers = { cookie, origin, 'x-mail-client': '1', 'content-type': 'application/json' }
  const connect = await app.request(origin + '/api/connect', {
    method: 'POST',
    headers,
    body: JSON.stringify({ provider: 'gmail' }),
  })
  const url = new URL(((await connect.json()) as { url: string }).url)
  const callback = origin + '/oauth/gmail?code=test&state=' + url.searchParams.get('state')
  const result = await app.request(callback, { headers: { cookie } })
  assert.match(result.headers.get('location') ?? '', /connected=1/)
  await Promise.all(service.locks.values())
  const overview = await app.request(origin + '/api/overview', { headers })
  const body = await overview.text()
  assert.match(body, /first@example.org/)
  assert.doesNotMatch(body, /private-value|mock-token|example-secret|checkpoints/)
  const search = await app.request(origin + '/api/search', {
    headers,
    method: 'POST',
    body: '{"folder":"inbox"}',
  })
  assert.match(await search.text(), /Signed-in sync/)
  const replay = await app.request(callback, { headers: { cookie } })
  assert.match(replay.headers.get('location') ?? '', /failed/)
  db.db.close()
})
