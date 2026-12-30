import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { ZodError, z } from 'zod'
import type { People } from '@agent-access/client'
import { type Service, query } from './service.ts'
import { MailError } from './sdk.ts'
import { publicAccount } from './store.ts'
import { backgroundSync } from './background.ts'
import { verifyPubSub, graphWake } from './notifications.ts'
import { seed } from './demo.ts'
/** What `pnpm build` made for the browser. */
const page = [
  { path: '/', file: 'index.html', type: 'text/html' },
  { path: '/app.css', file: 'app.css', type: 'text/css' },
  { path: '/app.js', file: 'app.js', type: 'text/javascript' },
].map((p) => ({ ...p, body: readFileSync(new URL('../dist/' + p.file, import.meta.url), 'utf8') }))
export function appFor(mail: Service, people?: People) {
  const app = new Hono<{ Variables: { owner: string; browser: string } }>()
  const { db } = mail,
    { origin, clients } = mail.auth.config
  if (!people && (Object.keys(clients).length || db.accounts().some((a) => !a.demo)))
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
      const accounts = db.accounts()
      for (const event of events.value)
        for (const a of graphWake(accounts, event)) background.wake(a, !!event.lifecycleEvent)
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
      for (const a of db.accounts())
        if (a.provider === 'gmail' && a.watch && a.email === emailAddress) background.wake(a)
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
        db.transaction(() => seed(db, fresh))
      }
    }
    c.set('owner', user?.person.id ?? browser)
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
  app.get('/api/overview', (c) => {
    const accounts = db.accounts(c.var.owner)
    const counts: Record<string, number> = {}
    for (const a of accounts)
      for (const m of db.list(a)) {
        if (m.folder === 'inbox' && m.unread) {
          counts.inbox = (counts.inbox ?? 0) + 1
          counts[a.id] = (counts[a.id] ?? 0) + 1
        }
        if (m.folder === 'drafts') counts.drafts = (counts.drafts ?? 0) + 1
      }
    return c.json({
      accounts: accounts.map(publicAccount),
      pending: accounts.flatMap((a) => db.pending(a).map((s) => ({ ...s, accountId: a.id }))),
      counts,
      demo: !people,
      providers: Object.keys(clients),
    })
  })
  app.post('/api/connect', async (c) => {
    const { provider, accountId } = z
      .object({ provider: z.enum(['gmail', 'outlook']), accountId: z.string().optional() })
      .parse(await c.req.json())
    if (accountId) db.account(c.var.owner, accountId)
    return c.json(await mail.auth.begin(c.var.owner, provider, c.var.browser, accountId))
  })
  app.get('/oauth/:provider', async (c) => {
    try {
      const provider = z.enum(['gmail', 'outlook']).parse(c.req.param('provider'))
      const { email, grant, accountId } = await mail.auth.finish(
        c.var.owner,
        provider,
        c.var.browser,
        new URL(c.req.url),
      )
      const a = await mail.attach(c.var.owner, provider, email, grant, accountId)
      void mail.run(a.owner, a.id, 'sync', {}).catch(() => {})
      return c.redirect('/?connected=1')
    } catch {
      return c.redirect('/?connection=failed')
    }
  })
  app.post('/api/find', async (c) => {
    const { term, accountId } = z
      .object({ term: z.string().trim().min(1).max(500), accountId: z.string().optional() })
      .parse(await c.req.json())
    return c.json(await mail.find(c.var.owner, term, accountId))
  })
  app.post('/api/search', async (c) => c.json(db.search(c.var.owner, query.parse(await c.req.json()))))
  app.post('/api/:id/:op', async (c) =>
    c.json(await mail.run(c.var.owner, c.req.param('id'), c.req.param('op'), await c.req.json())),
  )
  for (const { path, body, type } of page)
    app.get(path, (c) => c.body(body, 200, { 'Content-Type': type + '; charset=utf-8' }))
  return app
}
