import { Store, newAccount } from '../src/store.ts'
import { Service } from '../src/service.ts'
import { seed } from '../src/demo.ts'
import type { Draft, Provider } from '../src/sdk.ts'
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
export function setup() {
  const db = new Store(':memory:', key),
    mail = new Service(db, { origin, clients: {} })
  seed(db, 'one')
  seed(db, 'two')
  const [a, b] = db.accounts('one')
  return {
    db,
    mail,
    a,
    b,
    run: (op: string, body: unknown) => mail.run('one', a.id, op, body) as Promise<any>,
  }
}
export function fake(
  provider: Provider,
  handler: (path: string, init: RequestInit) => Response | Promise<Response>,
) {
  const db = new Store(':memory:', key)
  const calls: { path: string; init: RequestInit }[] = []
  const mail = new Service(db, {
    origin,
    clients: { [provider]: client },
    fetch: async (url, init = {}) => {
      const u = new URL(String(url))
      const path = u.pathname.replace(/^\/(gmail\/v1\/users|v1\.0)\/me/, '') + u.search
      calls.push({ path, init })
      return handler(path, init)
    },
  })
  const a = newAccount('one', provider, input.from, grant)
  db.insert(a)
  return {
    db,
    mail,
    calls,
    a,
    api: mail.adapter(a),
    run: (op: string, body: unknown) => mail.run('one', a.id, op, body) as Promise<any>,
  }
}
