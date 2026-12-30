import { mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { readPeople } from '@agent-access/client'
import { Store } from './store.ts'
import { Service } from './service.ts'
import { appFor } from './server.ts'
import type { Config } from './auth.ts'
const env: NodeJS.ProcessEnv =
  process.env.MAIL_DEMO === '1' ? { PORT: process.env.PORT, HOST: process.env.HOST } : process.env
const port = Number(env.PORT ?? 3000),
  hostname = env.HOST ?? '127.0.0.1'
const origin = new URL(env.MAIL_ORIGIN ?? 'http://localhost:' + port).origin
const live = !!(env.OWNER_KEY || env.AGENT_ACCESS_URL)
const clients: Config['clients'] = {}
for (const p of ['gmail', 'outlook'] as const) {
  const prefix = p === 'gmail' ? 'GOOGLE' : 'MICROSOFT'
  const id = env[prefix + '_CLIENT_ID'],
    secret = env[prefix + '_CLIENT_SECRET']
  if (id || secret) {
    if (!id || !secret || !live) throw Error('Set authentication and both ' + prefix + ' credentials.')
    clients[p] = { id, secret }
  }
}
if (live && !origin.startsWith('https://') && !['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
  throw Error('Live mail needs HTTPS outside localhost.')
if (live && !env.MAIL_KEY) throw Error('Set MAIL_KEY to a persistent random 32-byte key in base64.')
if (live) mkdirSync('data', { recursive: true, mode: 0o700 })
const people = live
  ? readPeople(env, { origin, resource: origin + '/mcp', project: 'mail', scopes: [] })
  : undefined
const db = new Store(
  live ? 'data/mail.sqlite' : ':memory:',
  live ? Buffer.from(env.MAIL_KEY!, 'base64') : randomBytes(32),
)
const push: Config['push'] = {}
if (env.GMAIL_TOPIC) {
  if (!env.GMAIL_SUBSCRIPTION || !env.GMAIL_PUSH_SERVICE_ACCOUNT)
    throw Error('Gmail push requires a subscription and service account.')
  push.google = {
    topic: env.GMAIL_TOPIC,
    subscription: env.GMAIL_SUBSCRIPTION,
    serviceAccount: env.GMAIL_PUSH_SERVICE_ACCOUNT,
  }
}
if (env.GRAPH_PUSH === '1') push.microsoft = true
if ((push.microsoft || push.google) && (!live || !origin.startsWith('https://')))
  throw Error('Use authenticated HTTPS for notifications.')
const mail = new Service(db, { clients, origin, push })
const app = appFor(mail, people)
serve({ fetch: app.fetch, port, hostname }, () =>
  console.log('Agent Mail · ' + (live ? 'private' : 'demo') + ' · ' + origin),
)
if (people)
  setInterval(async () => {
    for (const a of db.accounts()) {
      if (mail.locks.has(a.id) || Date.now() - a.synced < 55000 || (a.backoff && a.backoff > Date.now()))
        continue
      try {
        if (await people.identity(a.owner)) void mail.run(a.owner, a.id, 'sync', {}).catch(() => {})
      } catch {
        /* A directory outage must not authorize a sync. */
      }
    }
  }, 60000).unref()
