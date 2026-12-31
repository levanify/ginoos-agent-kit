import type { DatabaseSync } from 'node:sqlite'
import { randomBytes, createCipheriv, createDecipheriv, createHmac, randomUUID } from 'node:crypto'
import { openDatabase, type Database, type Sql } from '@agent-kit/database'
import {
  MailError,
  type Account,
  type Folder,
  type Message,
  type Query,
  type Detail,
  type Submission,
  type Page,
  type Provider,
} from './sdk.ts'
export type { Sql }
export type Grant = { access: string; refresh: string; expires: number; subject: string }
/** Who asks: a person, and the organizations that they are in at this moment. */
export type Who = { owner: string; organizations: readonly string[] }
export type Local = Omit<Account, 'organization'> & {
  owner: string
  /** The organization that it was connected for. Null when it belongs to the person alone. */
  organization: string | null
  grant?: Grant | undefined
  watch?: { id: string; renew: number; secret?: string } | undefined
  checkpoints: Record<string, string>
  folders: Record<string, Folder>
  /** The messages that the provider could not give, those tried last at the end. */
  missed?: string[] | undefined
  backoff?: number
}
/** What a browser may know of an account. Named one by one, so that a new secret in Local stays here. */
export function publicAccount(a: Local): Account {
  return {
    id: a.id,
    provider: a.provider,
    email: a.email,
    name: a.name,
    signature: a.signature,
    demo: a.demo,
    collections: a.collections,
    aliases: a.aliases,
    synced: a.synced,
    error: a.error,
    partial: a.partial,
    missing: a.missed?.length || undefined,
    pushError: a.pushError,
    organization: a.organization ?? undefined,
  } satisfies Record<keyof Account, unknown>
}
/** A sign-in at a provider that has begun. */
export type Connecting = {
  owner: string
  verifier: string
  browser: string
  provider: Provider
  expires: number
  accountId: string | undefined
  organization: string | null
}
/** Without the body and the files. A live account keeps only this. */
function summary(m: Message | Detail): Message {
  const body = { files: 0, html: 0, text: 0, omitted: 0 }
  const { files: _files, html: _html, text: _text, omitted: _omitted, ...rest } = { ...body, ...m }
  return rest
}
export const missing = () => new MailError('missing', 'This item is unavailable.', 404)
export const conflict = () =>
  new MailError(
    'conflict',
    'The draft changed elsewhere. Your edits are still here. Check the provider before saving a copy.',
    409,
  )
export const AUTH = () => new MailError('auth', 'Reconnect this account to continue.', 401)
type Fields = Partial<Omit<Local, 'id' | 'owner' | 'organization' | 'provider'>>
/** Encrypts what is kept with the key of this server. Records of every earlier version open with it. */
class Seal {
  private key: Buffer
  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error('MAIL_KEY must be a base64-encoded 32-byte key.')
    this.key = key
  }
  encode(obj: unknown) {
    const nonce = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key, nonce)
    const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()])
    return Buffer.concat([nonce, c.getAuthTag(), data]).toString('base64')
  }
  decode<T>(value: unknown): T {
    const b = Buffer.from(String(value), 'base64')
    const d = createDecipheriv('aes-256-gcm', this.key, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString())
  }
  /**
   * Stands for one draft of one mailbox in `sends`, whoever connected it, and also after the account is
   * disconnected and connected again. A fingerprint, because nothing about the mail may stay after that.
   */
  draft(a: Local, id: string) {
    const names = JSON.stringify([a.provider, a.grant?.subject ?? a.id, id])
    return createHmac('sha256', this.key).update(names).digest('base64')
  }
}
/** Brings a copy of the SQLite file of any earlier version to the last one. A wrong key stops here. */
function upgrade(old: DatabaseSync, seal: Seal) {
  old.exec(`
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,owner TEXT,body TEXT);
 CREATE TABLE IF NOT EXISTS messages(account TEXT REFERENCES accounts ON DELETE CASCADE,id TEXT,body TEXT,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS submissions(account TEXT REFERENCES accounts ON DELETE CASCADE,id TEXT,draft TEXT,revision TEXT,body TEXT,PRIMARY KEY(account,id),UNIQUE(account,draft,revision));
 CREATE TABLE IF NOT EXISTS meta(id TEXT PRIMARY KEY,body TEXT);
 CREATE TABLE IF NOT EXISTS sends(draft TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS doubted(account TEXT REFERENCES accounts ON DELETE CASCADE,id TEXT,PRIMARY KEY(account,id));`)
  const probe = old.prepare("SELECT body FROM meta WHERE id='key'").get()
  if (probe) seal.decode(probe.body)
  // A database from before the table `sends` has these notes only with its accounts.
  for (const { body } of old.prepare('SELECT body FROM accounts').all()) {
    const a = seal.decode<Local>(body)
    for (const row of old.prepare('SELECT body FROM submissions WHERE account=?').all(a.id)) {
      const s = seal.decode<Submission>(row.body)
      if (s.state !== 'rejected')
        old.prepare('INSERT OR IGNORE INTO sends VALUES(?)').run(seal.draft(a, s.draftId))
    }
  }
}
/** For work that goes on with an account that somebody was already allowed to use. */
const itself = (a: Local): Who => ({ owner: a.owner, organizations: a.organization ? [a.organization] : [] })
// Bodies are encrypted. What stands beside one is what its row is found by. `number` keeps the order in which rows were
// made, and ids are in the order of their bytes.
const MIGRATIONS = [
  `CREATE TABLE accounts(
     id text PRIMARY KEY, owner text NOT NULL, organization text, body text NOT NULL,
     number bigint GENERATED BY DEFAULT AS IDENTITY, busy_by text, busy_until timestamptz);
   CREATE INDEX accounts_of_owner ON accounts(owner);
   CREATE TABLE messages(
     account text NOT NULL REFERENCES accounts ON DELETE CASCADE, id text COLLATE "C" NOT NULL, body text NOT NULL,
     PRIMARY KEY(account, id));
   CREATE TABLE submissions(
     account text NOT NULL REFERENCES accounts ON DELETE CASCADE, id text NOT NULL, draft text NOT NULL,
     revision text NOT NULL, body text NOT NULL, number bigint GENERATED BY DEFAULT AS IDENTITY,
     PRIMARY KEY(account, id), UNIQUE(account, draft, revision));
   CREATE TABLE doubted(
     account text NOT NULL REFERENCES accounts ON DELETE CASCADE, id text COLLATE "C" NOT NULL,
     PRIMARY KEY(account, id));
   CREATE TABLE sends(draft text PRIMARY KEY);
   CREATE TABLE meta(id text PRIMARY KEY, body text NOT NULL);
   CREATE TABLE connecting(state text PRIMARY KEY, body text NOT NULL, expires bigint NOT NULL);`,
]
/** One person, and only what they connected for themselves or for an organization that they are in now. */
const allowed = 'owner = $1 AND (organization IS NULL OR organization = ANY($2))'
type Row = { body: string; organization: string | null }
type Place = { url: string; key: Buffer; pool?: number | undefined; file?: string | undefined }
export class Store {
  db: Database
  seal: Seal
  private constructor(db: Database, seal: Seal) {
    this.db = db
    this.seal = seal
  }
  /** `url` is a server, a folder, `memory:` or the SQLite file of 0.1.0. `file` fills a new database on a server. */
  static async open({ url, key, pool, file }: Place) {
    const seal = new Seal(key)
    const tables = ['accounts', 'messages', 'submissions', 'meta', 'sends', 'doubted']
    const sqlite = { file, tables, upgrade: (old: DatabaseSync) => upgrade(old, seal) }
    const db = await openDatabase({ url, name: 'mail', migrations: MIGRATIONS, pool, sqlite })
    try {
      const probe = "INSERT INTO meta VALUES('key', $1) ON CONFLICT DO NOTHING"
      await db.run(probe, [seal.encode('agent-mail')])
      seal.decode((await db.one<Row>("SELECT body FROM meta WHERE id = 'key'"))?.body)
    } catch (e) {
      await db.close()
      throw e
    }
    return new Store(db, seal)
  }
  close() {
    return this.db.close()
  }
  /** All of it or nothing. Give `sql` to every method that is called inside, and never wait for a provider there. */
  transaction<T>(work: (sql: Sql) => Promise<T>) {
    return this.db.transaction(work)
  }
  private read({ body, organization }: Row): Local {
    return { ...this.seal.decode<Local>(body), organization }
  }
  /** Those that this person may use now, or without a person those of everybody. */
  async accounts(who?: Who, sql: Sql = this.db) {
    const [where, values] = who ? [' WHERE ' + allowed, [who.owner, [...who.organizations]]] : ['', []]
    const rows = await sql.all<Row>(
      'SELECT body, organization FROM accounts' + where + ' ORDER BY number',
      values,
    )
    return rows.map((r) => this.read(r))
  }
  async account({ owner, organizations }: Who, id: string, sql: Sql = this.db, end = '') {
    const one = 'SELECT body, organization FROM accounts WHERE ' + allowed + ' AND id = $3' + end
    const r = await sql.one<Row>(one, [owner, [...organizations], id])
    if (!r) throw missing()
    return this.read(r)
  }
  async insert(a: Local, sql: Sql = this.db) {
    const row = [a.id, a.owner, a.organization, this.seal.encode(a)]
    await sql.run('INSERT INTO accounts(id, owner, organization, body) VALUES($1, $2, $3, $4)', row)
  }
  /**
   * Finds the account of the mailbox that `a` stands for, or stores `a`. Two that connect the same mailbox at the
   * same moment get one account. `accountId` is the one that has to be found.
   */
  connect(who: Who, a: Local, accountId?: string) {
    return this.db.transaction(
      async (sql) => {
        const same = (await this.accounts(who, sql)).filter(
          (x) => x.provider === a.provider && x.grant?.subject === a.grant?.subject,
        )
        // One from before organizations were noted stays the person's own.
        const prior = accountId
          ? same.find((x) => x.id === accountId)
          : (same.find((x) => x.organization === a.organization) ?? same.find((x) => x.organization === null))
        if (accountId && !prior) throw new MailError('identity', 'Reconnect the original mailbox.')
        if (!prior) await this.insert(a, sql)
        return prior ?? a
      },
      { lock: 'connect:' + who.owner },
    )
  }
  /**
   * Waits until nobody works with this account, on any server that shares the database, and then keeps others away
   * until `release`. No connection is held meanwhile. When a server ends in the middle of its work, the account is
   * free again after 30 seconds.
   */
  async claim(who: Who, id: string) {
    const by = randomUUID()
    const keep =
      "UPDATE accounts SET busy_by = $1, busy_until = now() + interval '30 seconds' WHERE id = $2 AND "
    const take = keep + '(busy_until IS NULL OR busy_until < now()) RETURNING body, organization'
    let row: Row | undefined
    for (;;) {
      await this.account(who, id)
      row = await this.db.one<Row>(take, [by, id])
      if (row) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    // One that fails is made up for by the next.
    const again = setInterval(() => void this.db.run(keep + 'busy_by = $1', [by, id]).catch(() => {}), 10000)
    again.unref()
    const release = async () => {
      clearInterval(again)
      // The work is done, so a failure here must not look like a failure of the work.
      const free = 'UPDATE accounts SET busy_by = NULL, busy_until = NULL WHERE id = $1 AND busy_by = $2'
      await this.db.run(free, [id, by]).catch(() => {})
    }
    return { a: this.read(row), release }
  }
  /**
   * Writes these fields, here and in the database, and no others: `a` may be as old as a long sync,
   * and somebody else may have written the rest since. A function gets the account as it is now.
   */
  async change(a: Local, fields: Fields | ((now: Local) => Fields)) {
    const written = await this.db.transaction(async (sql) => {
      const now = await this.account(itself(a), a.id, sql, ' FOR NO KEY UPDATE')
      const some = typeof fields === 'function' ? fields(now) : fields
      await sql.run('UPDATE accounts SET body = $1 WHERE id = $2', [
        this.seal.encode({ ...now, ...some }),
        a.id,
      ])
      return some
    })
    Object.assign(a, written)
  }
  async remove(a: Local) {
    await this.db.run('DELETE FROM accounts WHERE id = $1', [a.id])
  }
  async put(a: Local, m: Message | Detail, sql: Sql = this.db) {
    if (m.accountId !== a.id) throw missing()
    await sql.run(
      `WITH seen AS (DELETE FROM doubted WHERE account = $1 AND id = $2)
       INSERT INTO messages VALUES($1, $2, $3) ON CONFLICT (account, id) DO UPDATE SET body = excluded.body`,
      [a.id, m.id, this.seal.encode(a.demo ? m : summary(m))],
    )
  }
  async drop(a: Local, id: string, sql: Sql = this.db) {
    await sql.run(
      `WITH seen AS (DELETE FROM doubted WHERE account = $1 AND id = $2)
       DELETE FROM messages WHERE account = $1 AND id = $2`,
      [a.id, id],
    )
  }
  /**
   * Notes that these messages may be gone, because the provider lost count of what changed and everything
   * has to be read again. They stay in the list until then. Whatever is seen again is no longer doubted.
   */
  async doubt(a: Local, messages: Message[]) {
    const ids = messages.map((m) => m.id)
    await this.db.run('INSERT INTO doubted SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [a.id, ids])
  }
  async keep(a: Local, id: string) {
    await this.db.run('DELETE FROM doubted WHERE account = $1 AND id = $2', [a.id, id])
  }
  async doubted(a: Local) {
    const some = 'account = $1 AND id IN (SELECT id FROM doubted WHERE account = $1)'
    const rows = await this.db.all<Row>('SELECT body FROM messages WHERE ' + some + ' ORDER BY id', [a.id])
    return rows.map((r) => this.seal.decode<Detail>(r.body))
  }
  async find(a: Local, id: string) {
    const row = await this.db.one<Row>('SELECT body FROM messages WHERE account = $1 AND id = $2', [a.id, id])
    return row && this.seal.decode<Detail>(row.body)
  }
  async get(a: Local, id: string) {
    const found = await this.find(a, id)
    if (!found) throw missing()
    return found
  }
  async list(a: Local) {
    const rows = await this.db.all<Row>('SELECT body FROM messages WHERE account = $1 ORDER BY id', [a.id])
    return rows.map((r) => summary(this.seal.decode<Detail>(r.body)))
  }
  async pending(a: Local) {
    const last = 'SELECT body FROM submissions WHERE account = $1 ORDER BY number DESC LIMIT 100'
    return (await this.db.all<Row>(last, [a.id]))
      .map((r) => this.seal.decode<Submission>(r.body))
      .filter((s) => s.state === 'checking' || s.state === 'submitted')
  }
  async submission(a: Local, id: string) {
    const one = 'SELECT body FROM submissions WHERE account = $1 AND id = $2'
    const r = await this.db.one<Row>(one, [a.id, id])
    return r && this.seal.decode<Submission>(r.body)
  }
  /**
   * Notes a send before it is asked for. A draft gets one, whatever its revision: the provider may have
   * delivered it although it still shows the draft. Only what the provider refused can be tried again.
   */
  reserve(a: Local, s: Submission) {
    return this.db.transaction(async (sql) => {
      const note = 'INSERT INTO sends VALUES($1) ON CONFLICT DO NOTHING'
      if (!(await sql.run(note, [this.seal.draft(a, s.draftId)])))
        throw new MailError('duplicate', 'Already submitted. Check Sent before trying again.', 409)
      // In place of a try that was refused.
      const what = [a.id, s.draftId, s.revision]
      await sql.run('DELETE FROM submissions WHERE account = $1 AND draft = $2 AND revision = $3', what)
      await sql.run(
        'INSERT INTO submissions(account, draft, revision, id, body) VALUES($1, $2, $3, $4, $5)',
        [...what, s.id, this.seal.encode(s)],
      )
    })
  }
  async record(a: Local, s: Submission, sql: Sql = this.db) {
    await sql.run(
      `WITH refused AS (DELETE FROM sends WHERE draft = $4 AND $5)
       UPDATE submissions SET body = $3 WHERE account = $1 AND id = $2`,
      [a.id, s.id, this.seal.encode(s), this.seal.draft(a, s.draftId), s.state === 'rejected'],
    )
  }
  /** Keeps what a sign-in at a provider needs when the browser comes back, to whichever server that is. */
  async begin(state: string, p: Connecting) {
    await this.db.run('DELETE FROM connecting WHERE expires < $1', [Date.now()])
    await this.db.run('INSERT INTO connecting VALUES($1, $2, $3)', [state, this.seal.encode(p), p.expires])
  }
  /** Gives it only once. */
  async finish(state: string) {
    const r = await this.db.one<Row>('DELETE FROM connecting WHERE state = $1 RETURNING body', [state])
    return r && this.seal.decode<Connecting>(r.body)
  }
  async search(who: Who, q: Query): Promise<Page> {
    const { owner } = who
    const accounts = q.accountId ? [await this.account(who, q.accountId)] : await this.accounts(who)
    const contains = (hay: string, needle?: string) =>
      !needle || hay.toLowerCase().includes(needle.toLowerCase())
    const rows = (await Promise.all(accounts.map((a) => this.list(a)))).flat().filter((m) => {
      const sender = [m.from.name, m.from.email].join(' '),
        to = [...m.to, ...m.cc, ...m.bcc].map((x) => [x.email, x.name].join(' ')).join(' ')
      return (
        (!q.folder || q.folder === 'all' || (q.folder === 'starred' ? m.starred : m.folder === q.folder)) &&
        (!q.tag || m.tags.includes(q.tag)) &&
        (!q.unread || m.unread) &&
        (!q.files || m.hasFiles) &&
        (!q.after || m.date >= q.after) &&
        (!q.before || m.date < q.before) &&
        contains(sender, q.from) &&
        contains(to, q.to) &&
        contains(m.subject, q.subject) &&
        contains([sender, to, m.subject, m.preview].join(' '), q.q)
      )
    })
    const order = (m: Message) => [String(m.date).padStart(16, '0'), m.accountId, m.id].join(':')
    rows.sort((a, b) => (order(a) > order(b) ? -1 : 1))
    const { cursor, limit = 40, ...params } = q
    let after = ''
    if (cursor) {
      try {
        const c = this.seal.decode<{ owner: string; params: object; after: string }>(cursor)
        if (c.owner !== owner || JSON.stringify(c.params) !== JSON.stringify(params)) throw Error()
        after = c.after
      } catch {
        throw new MailError('cursor', 'The search changed. Start again.')
      }
    }
    const available = after ? rows.filter((m) => order(m) < after) : rows,
      items = available.slice(0, limit),
      last = items.at(-1)
    return {
      items,
      total: rows.length,
      next:
        last && available.length > limit
          ? this.seal.encode({ owner, params, after: order(last) })
          : undefined,
      unavailable: accounts.filter((a) => a.error).map((a) => a.id),
      partial: accounts.filter((a) => a.partial).map((a) => a.id),
    }
  }
}
export function newAccount(
  owner: string,
  provider: Account['provider'],
  email: string,
  grant?: Grant,
  organization: string | null = null,
): Local {
  return {
    id: randomUUID(),
    owner,
    organization,
    provider,
    email,
    name: email,
    signature: '',
    demo: !grant,
    grant,
    checkpoints: {},
    folders: {},
    collections: [],
    aliases: [email],
    synced: 0,
    partial: true,
  }
}
