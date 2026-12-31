import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { ZodError, z } from 'zod'
import type { Membership, People } from '@agent-access/client'
import { type Service, query, whoIs } from './service.ts'
import { MailError, type Overview } from './sdk.ts'
import { publicAccount, type Who } from './store.ts'
import { backgroundSync } from './background.ts'
import { verifyPubSub, graphWake } from './notifications.ts'
import { seed } from './demo.ts'
const provider = z.enum(['gmail', 'outlook'])
/** What `pnpm build` made for the browser. */
const page = [
  { path: '/', file: 'index.html', type: 'text/html' },
  { path: '/app.css', file: 'app.css', type: 'text/css' },
  { path: '/app.js', file: 'app.js', type: 'text/javascript' },
].map((p) => ({ ...p, body: readFileSync(new URL('../dist/' + p.file, import.meta.url), 'utf8') }))
export async function appFor(mail: Service, people?: People) {
  const app = new Hono<{ Variables: { who: Who; organizations: Membership[]; browser: string } }>()
  const { db } = mail,
    { origin, clients } = mail.auth.config
  if (!people && (Object.keys(clients).length || (await db.accounts()).some((a) => !a.demo)))
    throw Error('Authentication is required for live mail.')
  const sessions = new Set<string>()
  app.onError((err, c) => {
    if (err instanceof ZodError)
      return c.json(
        {
          code: 'invalid',
          message: 'Check ' + (err.issues[0]?.path.join('.') || 'the input') + ' and try again.',
        },
        400,
      )
    if (err instanceof MailError)
      return Response.json({ code: err.code, message: err.message }, { status: err.status })
    return c.json(
      { code: 'failed', message: 'Could not finish this request. Check your account and network.' },
      500,
    )
  })
  const { push } = mail.auth.config
  const background = people && backgroundSync(mail, people)
  const atMost = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) => c.json({ code: 'size', message: 'Message is too large.' }, 413),
    })
  app.use('/hooks/*', atMost(1000000))
  if (push?.microsoft && background)
    app.post('/hooks/outlook', async (c) => {
      const challenge = c.req.query('validationToken')
      if (challenge) return c.text(challenge)
      const events = z
        .object({
          value: z
            .array(
              z.object({
                subscriptionId: z.string(),
                clientState: z.string(),
                lifecycleEvent: z.string().optional(),
              }),
            )
            .max(500),
        })
        .parse(await c.req.json())
      const accounts = await db.accounts()
      for (const event of events.value)
        for (const a of graphWake(accounts, event)) await background.wake(a, !!event.lifecycleEvent)
      return c.body(null, 202)
    })
  const cfg = push?.google
  if (cfg && background)
    app.post('/hooks/gmail', async (c) => {
      if (!(await verifyPubSub(c.req.header('Authorization') ?? '', origin, cfg.serviceAccount)))
        return c.body(null, 403)
      const payload = z
        .object({ subscription: z.string(), message: z.object({ data: z.string() }) })
        .parse(await c.req.json())
      if (payload.subscription !== cfg.subscription) return c.body(null, 403)
      const { emailAddress } = z
        .object({ emailAddress: z.string() })
        .parse(JSON.parse(Buffer.from(payload.message.data, 'base64').toString()))
      for (const a of await db.accounts())
        if (a.provider === 'gmail' && a.watch && a.email === emailAddress) await background.wake(a)
      return c.body(null, 204)
    })
  app.use('*', async (c, next) => {
    const req = c.req.raw
    if (people) {
      const handled = await people.handle(req)
      if (handled) return handled
    }
    if (
      c.req.path.startsWith('/api/') &&
      (!c.req.header('X-Mail-Client') ||
        c.req.header('Sec-Fetch-Site') === 'cross-site' ||
        (people && c.req.header('origin') && c.req.header('origin') !== origin))
    )
      return c.json({ code: 'origin', message: 'Use the mail client.' }, 403)
    let browser = getCookie(c, 'mailBrowser')
    const user = await people?.who(req)
    if (people && !user)
      return c.req.path.startsWith('/api/')
        ? c.json({ code: 'login', message: 'Sign in again.' }, 401)
        : people.ask(req)
    if (!browser || (!people && !sessions.has(browser))) {
      const fresh = randomUUID()
      browser = fresh
      setCookie(c, 'mailBrowser', fresh, {
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
        secure: origin.startsWith('https:'),
      })
      if (!people) {
        sessions.add(fresh)
        await db.transaction((sql) => seed(db, fresh, sql))
      }
    }
    c.set('who', user ? whoIs(user) : { owner: browser, organizations: [] })
    c.set('organizations', user?.organizations ?? [])
    c.set('browser', browser)
    await next()
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'same-origin')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    return undefined
  })
  app.use('/api/*', atMost(39000000))
  app.get('/api/overview', async (c) => {
    const accounts = await db.accounts(c.var.who)
    const counts: Record<string, number> = {},
      pending: Overview['pending'] = []
    for (const a of accounts) {
      for (const m of await db.list(a)) {
        if (m.folder === 'inbox' && m.unread) {
          counts.inbox = (counts.inbox ?? 0) + 1
          counts[a.id] = (counts[a.id] ?? 0) + 1
        }
        if (m.folder === 'drafts') counts.drafts = (counts.drafts ?? 0) + 1
      }
      for (const s of await db.pending(a)) pending.push({ ...s, accountId: a.id })
    }
    return c.json({
      accounts: accounts.map(publicAccount),
      pending,
      counts,
      demo: !people,
      providers: z.array(provider).parse(Object.keys(clients)),
      organizations: c.var.organizations.map(({ id, name }) => ({ id, name })),
    } satisfies Overview)
  })
  /** What a new mailbox is connected for. A person in several organizations has to say it. */
  function belongs(organizations: Membership[], asked: string | undefined) {
    if (asked === undefined && organizations.length > 1)
      throw new MailError('organization', 'Choose the organization that this mailbox is for.')
    const found = asked === undefined ? organizations[0] : organizations.find((o) => o.id === asked)
    if (asked !== undefined && !found)
      throw new MailError('organization', 'You are not in this organization.', 403)
    return found?.id ?? null
  }
  app.post('/api/connect', async (c) => {
    const { who, browser, organizations } = c.var
    const asked = z
      .object({ provider, accountId: z.string().optional(), organization: z.string().optional() })
      .parse(await c.req.json())
    const { accountId } = asked
    // To connect a mailbox again changes nothing about whose it is.
    const organization = accountId
      ? (await db.account(who, accountId)).organization
      : belongs(organizations, asked.organization)
    return c.json(await mail.auth.begin(who.owner, asked.provider, browser, organization, accountId))
  })
  app.get('/oauth/:provider', async (c) => {
    try {
      const { who, browser } = c.var
      const service = provider.parse(c.req.param('provider'))
      const found = await mail.auth.finish(who.owner, service, browser, new URL(c.req.url))
      const a = await mail.attach(who, service, found)
      void mail.run(who, a.id, 'sync', {}).catch(() => {})
      return c.redirect('/?connected=1')
    } catch {
      return c.redirect('/?connection=failed')
    }
  })
  app.post('/api/find', async (c) => {
    const { term, accountId } = z
      .object({ term: z.string().trim().min(1).max(500), accountId: z.string().optional() })
      .parse(await c.req.json())
    return c.json(await mail.find(c.var.who, term, accountId))
  })
  app.post('/api/search', async (c) => c.json(await db.search(c.var.who, query.parse(await c.req.json()))))
  app.post('/api/:id/:op', async (c) =>
    c.json(await mail.run(c.var.who, c.req.param('id'), c.req.param('op'), await c.req.json())),
  )
  for (const { path, body, type } of page)
    app.get(path, (c) => c.body(body, 200, { 'Content-Type': type + '; charset=utf-8' }))
  return app
}
