import { existsSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { readPeople } from '@agent-access/client'
import { Store } from './store.ts'
import { Service } from './service.ts'
import { appFor } from './server.ts'
import { backgroundSync } from './background.ts'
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
const people = live
  ? readPeople(env, { origin, resource: origin + '/mcp', project: 'mail', scopes: [] })
  : undefined
if (live && !env.DATABASE_URL) mkdirSync('data', { recursive: true, mode: 0o700 })
// The file of 0.1.0 moves into the folder with its name and `.postgres`. After that it is not needed any more.
const kept = ['data/mail.sqlite.postgres', 'data/mail.sqlite'].find((path) => existsSync(path))
const db = await Store.open({
  url: live ? env.DATABASE_URL || kept || 'data/mail.postgres' : 'memory:',
  key: live ? Buffer.from(env.MAIL_KEY ?? '', 'base64') : randomBytes(32),
  pool: Number(env.DATABASE_POOL) || undefined,
  file: env.SQLITE_FILE || undefined,
})
const mail = new Service(db, { clients, origin, push })
const app = await appFor(mail, people)
const server = serve({ fetch: app.fetch, port, hostname }, () =>
  console.log('Agent Mail · ' + (live ? 'private' : 'demo') + ' · ' + origin),
)
const { poll } = people ? backgroundSync(mail, people) : { poll: async () => {} }
/** A poll that fails, because the database is away for a moment, is made up for by the next. */
const polling = setInterval(
  () => void poll().catch(() => console.error('Background sync could not read the database.')),
  60000,
)
polling.unref()
/** Ends what runs before the database closes, so that no send stays unclear and no mailbox stays claimed. */
async function stop() {
  clearInterval(polling)
  await new Promise((resolve) => server.close(resolve))
  while (mail.locks.size) await Promise.allSettled(mail.locks.values())
  await db.close()
  process.exit()
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void stop())
