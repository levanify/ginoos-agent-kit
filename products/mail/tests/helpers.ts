import type { Hono } from 'hono'
import { pretendPeople } from '@agent-access/client/testing'
import { newAccount, Store } from '../src/store.ts'
import type { Config } from '../src/auth.ts'
import { Service, type operation } from '../src/service.ts'
import { appFor } from '../src/server.ts'
import { seed } from '../src/demo.ts'
import { createMail, type Draft, type Provider } from '../src/sdk.ts'
export const key = Buffer.alloc(32, 45)
export const origin = 'http://localhost:3000'
export const client = { id: 'client-id', secret: 'client-secret' }
export const grant = {
  subject: 'stable-subject',
  access: 'mock-access',
  refresh: 'mock-refresh',
  expires: Date.now() + 600000,
}
export const input: Draft = {
  kind: 'new',
  from: 'alex@studiowest.example',
  to: ['person@example.com'],
  subject: 'Lunch',
  text: 'Hello',
  cc: [],
  bcc: [],
  files: [],
}
/** How many random cases a property tries. The nightly run sets more. */
export const runs = Number(process.env.RANDOM_RUNS ?? 100)
/** The value, or a failed test when there is none. */
export function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('The test expected a value here.')
  return value
}
export const signedIn = () => pretendPeople({ origin, resource: origin + '/mcp', scopes: [] })
/** A request of the page. */
export const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'x-mail-client': '1', 'content-type': 'application/json', ...headers },
})
/** A valid input for every operation, about the message or draft `id`. */
export const inputs = (id: string, revision: string, thread: string) =>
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
type App = Pick<Hono, 'request'>
/** The SDK as somebody's browser uses it: over HTTP, keeping the cookies that the server sets. */
export function browserOf(app: App, cookie = '') {
  return createMail({
    baseUrl: origin,
    fetch: async (url, init) => {
      const res = await app.request(String(url), { ...init, headers: { ...init?.headers, cookie } })
      const set = res.headers.get('set-cookie')?.split(';')[0]
      if (set) cookie = [cookie, set].filter(Boolean).join('; ')
      return res
    },
  })
}
/** Two people with two sample mailboxes each. `a` and `b` belong to the first. */
export function setup(clients: Config['clients'] = {}) {
  const people = signedIn(),
    one = people.person('One'),
    two = people.person('Two')
  const db = new Store(':memory:', key),
    mail = new Service(db, { origin, clients })
  seed(db, one.id)
  seed(db, two.id)
  const app = appFor(mail, people),
    sdk = browserOf(app, one.cookie)
  const accounts = db.accounts(one.id),
    a = must(accounts[0]),
    b = must(accounts[1])
  return {
    db,
    mail,
    app,
    people,
    one,
    two,
    a,
    b,
    sdk,
    other: browserOf(app, two.cookie),
    box: sdk.account(a.id),
  }
}
/** One live account whose provider is `handler`. */
export function fake(
  provider: Provider,
  handler: (path: string, init: RequestInit) => Response | Promise<Response>,
  push: Config['push'] = {},
) {
  const people = signedIn(),
    one = people.person('One')
  const db = new Store(':memory:', key)
  const calls: { path: string; init: RequestInit }[] = []
  const mail = new Service(db, {
    origin,
    clients: { [provider]: client },
    push,
    fetch: async (url, init = {}) => {
      const u = new URL(String(url))
      const path = u.pathname.replace(/^\/(gmail\/v1\/users|v1\.0)\/me/, '') + u.search
      calls.push({ path, init })
      return handler(path, init)
    },
  })
  const a = newAccount(one.id, provider, input.from, grant)
  db.insert(a)
  const app = appFor(mail, people),
    sdk = browserOf(app, one.cookie)
  return { db, mail, app, people, one, calls, a, api: mail.adapter(a), sdk, box: sdk.account(a.id) }
}
export const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name)
