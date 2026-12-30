import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createCipheriv, createDecipheriv, createHmac, randomUUID } from 'node:crypto'
import {
  MailError,
  type Account,
  type Folder,
  type Message,
  type Query,
  type Detail,
  type Submission,
  type Page,
} from './sdk.ts'
export type Grant = { access: string; refresh: string; expires: number; subject: string }
export type Local = Account & {
  owner: string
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
  } satisfies Record<keyof Account, unknown>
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
export class Store {
  db: DatabaseSync
  key: Buffer
  constructor(path: string, key: Buffer) {
    if (key.length !== 32) throw new Error('MAIL_KEY must be a base64-encoded 32-byte key.')
    this.key = key
    this.db = new DatabaseSync(path)
    this.db.exec(`
 PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,owner TEXT,body TEXT);
 CREATE TABLE IF NOT EXISTS messages(account TEXT REFERENCES accounts ON DELETE CASCADE,id TEXT,body TEXT,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS submissions(account TEXT REFERENCES accounts ON DELETE CASCADE,id TEXT,draft TEXT,revision TEXT,body TEXT,PRIMARY KEY(account,id),UNIQUE(account,draft,revision));
 CREATE TABLE IF NOT EXISTS meta(id TEXT PRIMARY KEY,body TEXT);
 CREATE TABLE IF NOT EXISTS sends(draft TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS doubted(account TEXT REFERENCES accounts ON DELETE CASCADE,id TEXT,PRIMARY KEY(account,id));`)
    this.transaction(() => {
      const probe = this.db.prepare('SELECT body FROM meta WHERE id=?').get('key')
      if (probe) this.decode(probe.body)
      else this.db.prepare('INSERT INTO meta VALUES(?,?)').run('key', this.encode('agent-mail'))
      // A database from before the table `sends` has these notes only with its accounts.
      for (const a of this.accounts())
        for (const s of this.submissions(a)) if (s.state !== 'rejected') this.hold(a, s.draftId)
    })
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
  close() {
    this.db.close()
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  accounts(owner?: string) {
    return (
      owner === undefined
        ? this.db.prepare('SELECT body FROM accounts').all()
        : this.db.prepare('SELECT body FROM accounts WHERE owner=?').all(owner)
    ).map((r) => this.decode<Local>(r.body))
  }
  account(owner: string, id: string) {
    const r = this.db.prepare('SELECT body FROM accounts WHERE owner=? AND id=?').get(owner, id)
    if (!r) throw missing()
    return this.decode<Local>(r.body)
  }
  insert(a: Local) {
    this.db.prepare('INSERT INTO accounts VALUES(?,?,?)').run(a.id, a.owner, this.encode(a))
  }
  /**
   * Writes these fields, here and in the database, and no others: `a` may be as old as a long sync,
   * and somebody else may have written the rest since.
   */
  change(a: Local, fields: Partial<Omit<Local, 'id' | 'owner' | 'provider'>>) {
    const body = this.encode({ ...this.account(a.owner, a.id), ...fields })
    this.db.prepare('UPDATE accounts SET body=? WHERE id=? AND owner=?').run(body, a.id, a.owner)
    Object.assign(a, fields)
  }
  remove(a: Local) {
    this.db.prepare('DELETE FROM accounts WHERE id=? AND owner=?').run(a.id, a.owner)
  }
  put(a: Local, m: Message | Detail) {
    if (m.accountId !== a.id) throw missing()
    this.db
      .prepare('INSERT OR REPLACE INTO messages VALUES(?,?,?)')
      .run(a.id, m.id, this.encode(a.demo ? m : summary(m)))
    this.keep(a, m.id)
  }
  drop(a: Local, id: string) {
    this.db.prepare('DELETE FROM messages WHERE account=? AND id=?').run(a.id, id)
    this.keep(a, id)
  }
  /**
   * Notes that these messages may be gone, because the provider lost count of what changed and everything
   * has to be read again. They stay in the list until then. Whatever is seen again is no longer doubted.
   */
  doubt(a: Local, messages: Message[]) {
    const note = this.db.prepare('INSERT OR IGNORE INTO doubted VALUES(?,?)')
    this.transaction(() => {
      for (const m of messages) note.run(a.id, m.id)
    })
  }
  keep(a: Local, id: string) {
    this.db.prepare('DELETE FROM doubted WHERE account=? AND id=?').run(a.id, id)
  }
  doubted(a: Local) {
    return this.db
      .prepare('SELECT id FROM doubted WHERE account=?')
      .all(a.id)
      .flatMap((r) => this.find(a, String(r.id)) ?? [])
  }
  find(a: Local, id: string) {
    const row = this.db.prepare('SELECT body FROM messages WHERE account=? AND id=?').get(a.id, id)
    return row && this.decode<Detail>(row.body)
  }
  get(a: Local, id: string) {
    const found = this.find(a, id)
    if (!found) throw missing()
    return found
  }
  list(a: Local) {
    return this.db
      .prepare('SELECT body FROM messages WHERE account=?')
      .all(a.id)
      .map((r) => summary(this.decode<Detail>(r.body)))
  }
  /**
   * Stands for one draft of one mailbox in `sends`, whoever connected it, and also after the account is disconnected and connected
   * again. A fingerprint, because nothing about the mail may stay after a disconnect.
   */
  private draft(a: Local, id: string) {
    const names = JSON.stringify([a.provider, a.grant?.subject ?? a.id, id])
    return createHmac('sha256', this.key).update(names).digest('base64')
  }
  private hold(a: Local, draftId: string) {
    return this.db.prepare('INSERT OR IGNORE INTO sends VALUES(?)').run(this.draft(a, draftId)).changes
  }
  private submissions(a: Local) {
    return this.db
      .prepare('SELECT body FROM submissions WHERE account=?')
      .all(a.id)
      .map((r) => this.decode<Submission>(r.body))
  }
  pending(a: Local) {
    return this.db
      .prepare('SELECT body FROM submissions WHERE account=? ORDER BY rowid DESC LIMIT 100')
      .all(a.id)
      .map((r) => this.decode<Submission>(r.body))
      .filter((s) => s.state === 'checking' || s.state === 'submitted')
  }
  submission(a: Local, id: string) {
    const r = this.db.prepare('SELECT body FROM submissions WHERE account=? AND id=?').get(a.id, id)
    return r ? this.decode<Submission>(r.body) : undefined
  }
  /**
   * Notes a send before it is asked for. A draft gets one, whatever its revision: the provider may have
   * delivered it although it still shows the draft. Only what the provider refused can be tried again.
   */
  reserve(a: Local, s: Submission) {
    this.transaction(() => {
      if (!this.hold(a, s.draftId))
        throw new MailError('duplicate', 'Already submitted. Check Sent before trying again.', 409)
      this.db
        .prepare('INSERT OR REPLACE INTO submissions VALUES(?,?,?,?,?)')
        .run(a.id, s.id, s.draftId, s.revision, this.encode(s))
    })
  }
  record(a: Local, s: Submission) {
    if (s.state === 'rejected')
      this.db.prepare('DELETE FROM sends WHERE draft=?').run(this.draft(a, s.draftId))
    this.db.prepare('UPDATE submissions SET body=? WHERE account=? AND id=?').run(this.encode(s), a.id, s.id)
  }
  search(owner: string, q: Query): Page {
    const accounts = q.accountId ? [this.account(owner, q.accountId)] : this.accounts(owner)
    const contains = (hay: string, needle?: string) =>
      !needle || hay.toLowerCase().includes(needle.toLowerCase())
    const rows = accounts
      .flatMap((a) => this.list(a))
      .filter((m) => {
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
        const c = this.decode<{ owner: string; params: object; after: string }>(cursor)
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
      next: last && available.length > limit ? this.encode({ owner, params, after: order(last) }) : undefined,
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
): Local {
  return {
    id: randomUUID(),
    owner,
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
