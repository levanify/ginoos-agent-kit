import { randomUUID } from 'node:crypto'
import { renew, unsubscribe } from './notifications.ts'
import { z } from 'zod'
import type { Identity } from '@agent-access/client'
import { MailError, type Action, type Draft, type Message, type Detail, type Submission } from './sdk.ts'
import {
  type Store,
  publicAccount,
  missing,
  conflict,
  type Local,
  newAccount,
  type Grant,
  type Who,
} from './store.ts'
import { Authorization, type Config } from './auth.ts'
import { Gmail } from './gmail.ts'
import { Graph } from './graph.ts'
import { demoDraft, demoUpdate } from './demo.ts'
import { checkFiles, mediaType } from './content.ts'
// A line break could add a header or a path segment to a provider request.
const line = z.string().refine((s) => !['\r', '\n', '\0'].some((c) => s.includes(c)))
const id = line
  .min(1)
  .max(1024)
  .refine((s) => s !== '.' && s !== '..')
const single = line.max(998)
const email = single.pipe(z.email())
const file = z.object({
  name: id,
  type: single.regex(mediaType),
  size: z.int().min(0).max(25000000),
  data: z.string(),
  remoteId: id.optional(),
  cid: id.optional(),
})
const draft = z.object({
  draftId: id.optional(),
  revision: id.optional(),
  parent: id.optional(),
  copyOf: z.object({ id, thread: id, references: z.array(single).max(1000).optional() }).optional(),
  kind: z.enum(['new', 'reply', 'replyAll', 'forward']),
  from: email,
  to: z.array(email).max(100),
  cc: z.array(email).max(100),
  bcc: z.array(email).max(100),
  text: z.string().max(1000000),
  html: z.string().max(2000000).optional(),
  subject: single,
  files: z.array(file).max(100),
})
const action = z.union([
  z.object({ type: z.literal('undo'), folder: z.enum(['trash', 'archive']) }),
  z.object({ type: z.enum(['read', 'star']), value: z.boolean() }),
  z.object({ type: z.enum(['archive', 'restore', 'trash']) }),
  z.object({ type: z.literal('move'), id }),
  z.object({ type: z.literal('tag'), id, value: z.boolean() }),
])
const settings = z.object({ name: single.min(1), signature: z.string().max(5000) })
const version = z.object({ draftId: id, revision: id })
const submission = version.extend({ key: id })
const updates = z.object({ ids: z.array(id).min(1).max(100), action })
/** What `account(id)` of the SDK can ask for. The switch in `run` answers each. */
export const operation = z.enum([
  'sync',
  'settings',
  'disconnect',
  'open',
  'thread',
  'draft',
  'discard',
  'send',
  'status',
  'update',
])
export const query = z
  .object({
    accountId: id.optional(),
    folder: z
      .enum(['all', 'starred', 'inbox', 'drafts', 'sent', 'archive', 'trash', 'junk', 'other'])
      .optional(),
    tag: id.optional(),
    q: single.optional(),
    from: single.optional(),
    to: single.optional(),
    subject: single.optional(),
    after: z.number().optional(),
    before: z.number().optional(),
    unread: z.boolean().optional(),
    files: z.boolean().optional(),
    limit: z.int().min(1).max(100).optional(),
    cursor: z.string().max(20000).optional(),
  })
  .strict()
/** A mailbox that a provider let somebody into. `accountId` when it has to be the one that they had. */
type Found = {
  email: string
  grant: Grant
  organization?: string | null
  accountId?: string | undefined
}
/** Providers give the same address with and without capitals. */
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase()
/** Whether it is time for the next sync. */
export const isDue = (a: Local) => Date.now() - a.synced >= 55000 && !(a.backoff && a.backoff > Date.now())
const verified = (a: Local, sender: string) => a.aliases.some((x) => same(x, sender))
export const whoIs = ({ person, organizations }: Identity): Who => ({
  owner: person.id,
  organizations: organizations.map((o) => o.id),
})
export class Service {
  db: Store
  auth: Authorization
  locks = new Map<string, Promise<unknown>>()
  constructor(db: Store, config: Config) {
    this.db = db
    this.auth = new Authorization(db, config)
  }
  async serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve()
    const current = prev.catch(() => {}).then(fn)
    this.locks.set(key, current)
    try {
      return await current
    } finally {
      if (this.locks.get(key) === current) this.locks.delete(key)
    }
  }
  /**
   * Works with an account of this person while nobody else does, on this server or on another one: a mailbox has one
   * sync, one save, one send and one renewal of its access at a time. The only way to work with an account.
   */
  private alone<T>(who: Who, accountId: string, work: (a: Local) => Promise<T>) {
    return this.serial(accountId, async () => {
      const { a, release } = await this.db.claim(who, accountId)
      try {
        return await work(a)
      } finally {
        await release()
      }
    })
  }
  /** Stores a mailbox, or its new access when the person already has it for that organization. */
  async attach(who: Who, provider: Local['provider'], found: Found): Promise<Local> {
    const { email, grant, organization = null, accountId } = found
    if (organization !== null && !who.organizations.includes(organization)) throw missing()
    const fresh = newAccount(who.owner, provider, email, grant, organization)
    const { id } = await this.db.connect(who, fresh, accountId)
    if (id === fresh.id) return fresh
    // Waits for what runs on the mailbox, because that ends by writing what it began with.
    const again = this.alone(who, id, async (a) => {
      const aliases = [email, ...a.aliases.filter((x) => !same(x, a.email) && !same(x, email))]
      // Without `settings` the next sync asks the provider for the senders again.
      const { settings: _old, ...checkpoints } = a.checkpoints
      await this.db.change(a, { grant, email, aliases, checkpoints, error: undefined })
      return a
    })
    // It may have been disconnected meanwhile.
    return again.catch((e) => {
      if (e instanceof MailError && e.code === 'missing') return this.attach(who, provider, found)
      throw e
    })
  }
  adapter(a: Local) {
    return a.provider === 'gmail' ? new Gmail(a, this.db, this.auth) : new Graph(a, this.db, this.auth)
  }
  async find(who: Who, term: string, accountId?: string) {
    const accounts = accountId ? [await this.db.account(who, accountId)] : await this.db.accounts(who)
    const unavailable: string[] = [],
      partial: string[] = []
    const groups = await Promise.all(
      accounts.map(async (a) => {
        try {
          return await this.alone(who, a.id, async (active) => {
            if (a.demo) {
              const found: Message[] = []
              for (const m of await this.db.list(active)) {
                const d = await this.db.get(active, m.id)
                const all = [d.text, m.subject, m.from.email, m.from.name, ...m.to.map((t) => t.email)]
                if (all.join(' ').toLowerCase().includes(term.toLowerCase())) found.push(m)
              }
              return found
            }
            const result = await this.adapter(active).find(term)
            for (const m of result.items) await this.db.put(active, m)
            if (result.partial) partial.push(a.id)
            return result.items
          })
        } catch {
          unavailable.push(a.id)
          return []
        }
      }),
    )
    const items = groups.flat().sort((a, b) => b.date - a.date)
    return { items, total: items.length, unavailable, partial }
  }
  async sync(a: Local) {
    if (a.backoff && a.backoff > Date.now())
      throw new MailError('throttled', 'Retry after the provider cooldown.', 429)
    const began = Date.now()
    try {
      a.error = undefined
      if (!a.demo) {
        const remote = this.adapter(a)
        await remote.sync()
        for (const s of (await this.db.pending(a)).slice(0, 5)) await this.reconcile(a, s)
        try {
          await renew(remote)
          a.pushError = false
        } catch {
          a.pushError = true
        }
      }
      // From the start, because the next one is due a minute after this one began, however long it took.
      a.synced = began
    } catch (e) {
      a.error = e instanceof MailError ? e.message : 'Provider unavailable. Showing cached mail.'
      throw e
    } finally {
      const { synced, error, partial, missed, pushError, aliases, collections, folders, checkpoints } = a
      const seen = { synced, error, partial, missed, pushError }
      await this.db.change(a, { ...seen, aliases, collections, folders, checkpoints })
    }
    return publicAccount(a)
  }
  async open(a: Local, messageId: string) {
    const m = a.demo ? await this.db.get(a, messageId) : await this.adapter(a).open(messageId)
    await this.db.put(a, m)
    return m
  }
  async checkDraft(a: Local, draftId: string, revision?: string) {
    const current = a.demo ? await this.db.get(a, draftId) : await this.adapter(a).draft(draftId)
    if (current.draftId !== draftId || current.revision !== revision) throw conflict()
    return current
  }
  async save(a: Local, d: Draft) {
    if (!verified(a, d.from)) throw new MailError('sender', 'Select a verified sender on this account.')
    checkFiles(d)
    if (!d.draftId && d.kind !== 'new' && !d.parent)
      throw new MailError('parent', 'Select the original message.')
    const prior = d.draftId ? await this.checkDraft(a, d.draftId, d.revision) : undefined
    const parent = !prior && d.parent ? await this.open(a, d.parent) : undefined
    const remote = this.adapter(a)
    let m: Detail
    try {
      m = a.demo ? demoDraft(a, d, parent, prior) : await remote.save(d, parent, prior)
    } catch (e) {
      if (!remote.touched) throw e
      throw new MailError('draft_unknown', 'Save could not be confirmed. Check Drafts before retrying.', 409)
    }
    await this.db.transaction(async (sql) => {
      if (prior) await this.db.drop(a, prior.id, sql)
      await this.db.put(a, m, sql)
    })
    return m
  }
  async submit(a: Local, s: Submission) {
    const db = this.db,
      existing = await db.submission(a, s.id)
    if (existing) {
      if (existing.draftId !== s.draftId || existing.revision !== s.revision)
        throw new MailError('conflict', 'This key was already used for another message.', 409)
      return existing
    }
    const current = await this.checkDraft(a, s.draftId, s.revision)
    if (!current.to.length && !current.cc.length && !current.bcc.length)
      throw new MailError('recipient', 'Add a recipient.')
    if (!verified(a, current.from.email)) throw new MailError('sender', 'Unverified sender.')
    s.at = Date.now()
    s.subject = current.subject
    await db.reserve(a, s)
    const remote = this.adapter(a)
    try {
      if (a.demo) {
        const sent = {
          ...current,
          id: randomUUID(),
          draftId: undefined,
          folder: 'sent' as const,
          date: Date.now(),
        }
        s.messageId = sent.id
        s.state = 'sent'
        await db.transaction(async (sql) => {
          await db.drop(a, current.id, sql)
          await db.put(a, sent, sql)
          await db.record(a, s, sql)
        })
      } else {
        s.messageId = await remote.send(s.draftId)
        s.state = 'submitted'
        await db.drop(a, current.id)
      }
    } catch {
      if (!remote.touched) s.state = 'rejected'
    }
    await db.record(a, s)
    return this.reconcile(a, s)
  }
  async reconcile(a: Local, s: Submission) {
    if (!a.demo && ['checking', 'submitted'].includes(s.state)) {
      const id = s.messageId ?? (a.provider === 'outlook' ? s.draftId : undefined)
      if (id)
        try {
          const row = await this.adapter(a).metadata(id)
          if (row.folder === 'sent' || (a.provider === 'gmail' && row.tags.includes('SENT'))) {
            s.state = 'sent'
            s.messageId = id
            await this.db.put(a, row)
            await this.db.record(a, s)
          }
        } catch {
          /* Sent may not yet be visible. Never resubmit here. */
        }
    }
    return s
  }
  async update(a: Local, m: Message, x: Action) {
    if (x.type === 'undo') {
      const latest = a.demo ? m : await this.adapter(a).metadata(m.id)
      if (latest.folder !== x.folder)
        throw new MailError('conflict', 'Message moved elsewhere. Undo skipped.', 409)
      x = { type: 'restore' }
      m = latest
    }
    if (m.folder === 'drafts') throw new MailError('draft', 'Discard the draft from its editor.')
    if (
      'id' in x &&
      !a.collections.some(
        (c) => c.id === x.id && (x.type === 'move' ? c.kind === 'folder' : c.kind !== 'folder'),
      )
    )
      throw missing()
    const changed = a.demo ? demoUpdate(await this.db.get(a, m.id), x) : await this.adapter(a).update(m, x)
    if (changed.id !== m.id) await this.db.drop(a, m.id)
    await this.db.put(a, changed)
  }
  /** The sync that nobody asked for, unless another server was faster. */
  poll(who: Who, accountId: string) {
    return this.alone(who, accountId, async (a) => (isDue(a) ? this.sync(a) : undefined))
  }
  /** What a person asks for. Reads the account as theirs, so nobody reaches one of somebody else. */
  run(who: Who, accountId: string, name: string, input: unknown) {
    return this.alone(who, accountId, async (a) => {
      const op = operation.safeParse(name).data
      if (!op) throw missing()
      switch (op) {
        case 'sync':
          return this.sync(a)
        case 'settings':
          await this.db.change(a, settings.parse(input))
          return publicAccount(a)
        case 'disconnect': {
          if (!a.demo)
            try {
              await unsubscribe(this.adapter(a))
            } catch {
              /* provider leases expire automatically */
            }
          await this.db.remove(a)
          if (a.provider === 'gmail' && a.grant)
            try {
              const body = new URLSearchParams({ token: a.grant.refresh })
              await this.auth.fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body }, 5000)
            } catch {
              /* The person can also remove access at Google. */
            }
          return { ok: true }
        }
        case 'open':
          return this.open(a, z.object({ messageId: id }).parse(input).messageId)
        case 'thread': {
          const t = z.object({ thread: id }).parse(input).thread
          const rows = a.demo
            ? (await this.db.list(a)).filter((m) => m.thread === t)
            : await this.adapter(a).thread(t)
          if (!a.demo) for (const m of rows) await this.db.put(a, m)
          return rows.sort((x, y) => x.date - y.date)
        }
        case 'draft':
          return this.save(a, draft.parse(input))
        case 'discard': {
          const { draftId, revision } = version.parse(input)
          const m = await this.checkDraft(a, draftId, revision)
          if (!a.demo) await this.adapter(a).discard(draftId)
          await this.db.drop(a, m.id)
          return { ok: true }
        }
        case 'send': {
          const { key, ...reviewed } = submission.parse(input)
          return this.submit(a, { ...reviewed, id: key, state: 'checking' })
        }
        case 'status': {
          const s = await this.db.submission(a, z.object({ key: id }).parse(input).key)
          if (!s) throw missing()
          return this.reconcile(a, s)
        }
        case 'update': {
          const { ids, action } = updates.parse(input),
            results: { id: string; error?: string }[] = []
          for (const item of new Set(ids)) {
            try {
              await this.update(a, await this.db.get(a, item), action)
              results.push({ id: item })
            } catch (e) {
              results.push({
                id: item,
                error: e instanceof MailError ? e.message : 'Unable to update message.',
              })
            }
          }
          return results
        }
      }
    })
  }
}
