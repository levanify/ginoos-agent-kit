import { z } from 'zod'
import parser from 'nodemailer/lib/addressparser'
import { Remote } from './auth.ts'
import { MailError, type Message, type Detail, type Draft, type Action, type Folder } from './sdk.ts'
import { readMime, mime } from './content.ts'
import { missing } from './store.ts'
const enc = encodeURIComponent
type Part = { filename?: string | undefined; parts?: Part[] | undefined }
const part: z.ZodType<Part> = z.object({
  filename: z.string().optional(),
  get parts() {
    return z.array(part).optional()
  },
})
const message = z.object({
  id: z.string(),
  threadId: z.string(),
  labelIds: z.array(z.string()).default([]),
  internalDate: z.coerce.number().default(0),
  snippet: z.string().default(''),
  payload: z
    .object({
      filename: z.string().optional(),
      parts: z.array(part).optional(),
      headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]),
    })
    .optional(),
})
type Raw = z.infer<typeof message>
const full = message.extend({ raw: z.string() })
const created = z.object({ id: z.string() })
const ids = z.array(created).default([])
const drafts = z.object({
  drafts: z.array(z.object({ id: z.string(), message: created })).default([]),
  nextPageToken: z.string().optional(),
})
const labels = z.object({
  labels: z.array(z.object({ id: z.string(), name: z.string(), type: z.string().optional() })).default([]),
})
const senders = z.object({
  sendAs: z
    .array(
      z.object({
        sendAsEmail: z.string(),
        isPrimary: z.boolean().optional(),
        verificationStatus: z.string().optional(),
      }),
    )
    .default([]),
})
const changes = z.object({
  history: z.array(z.object({ messages: ids })).default([]),
  historyId: z.string(),
  nextPageToken: z.string().optional(),
})
const list = z.object({ messages: ids, nextPageToken: z.string().optional() })
const attached = (p: Part | undefined): boolean => !!(p?.filename || p?.parts?.some(attached))
function folder(tags: string[]): Folder {
  for (const [label, folder] of Object.entries({
    TRASH: 'trash',
    SPAM: 'junk',
    DRAFT: 'drafts',
    INBOX: 'inbox',
    SENT: 'sent',
  } as const))
    if (tags.includes(label)) return folder
  return 'archive'
}
export class Gmail extends Remote {
  summary(raw: Raw, draftId?: string): Message {
    const head = (n: string) => raw.payload?.headers.find((h) => h.name.toLowerCase() === n)?.value ?? ''
    const addrs = (n: string) =>
      parser(head(n), { flatten: true }).map((x) => ({ email: x.address, name: x.name }))
    const tags = raw.labelIds
    return {
      accountId: this.a.id,
      id: raw.id,
      revision: raw.id,
      thread: raw.threadId,
      date: raw.internalDate,
      preview: raw.snippet,
      tags,
      folder: folder(tags),
      unread: tags.includes('UNREAD'),
      starred: tags.includes('STARRED'),
      from: addrs('from')[0] ?? { email: '' },
      to: addrs('to'),
      cc: addrs('cc'),
      bcc: addrs('bcc'),
      replyTo: addrs('reply-to'),
      subject: head('subject'),
      internetId: head('message-id'),
      hasFiles: attached(raw.payload) || head('content-type').toLowerCase().includes('multipart/mixed'),
      draftId,
    }
  }
  async metadata(id: string) {
    return this.summary(await this.read(message, '/messages/' + enc(id) + '?format=metadata'))
  }
  async open(id: string): Promise<Detail> {
    const raw = await this.read(full, '/messages/' + enc(id) + '?format=raw')
    const main = this.summary(raw)
    if (main.folder === 'drafts') {
      let page: string | undefined
      do {
        const path: string = '/drafts?maxResults=500' + (page ? '&pageToken=' + enc(page) : '')
        const data = await this.read(drafts, path)
        main.draftId = data.drafts.find((d) => d.message.id === id)?.id
        page = data.nextPageToken
      } while (!main.draftId && page)
      if (!main.draftId) throw missing()
    }
    const detail = await readMime(raw.raw)
    return { ...main, ...detail, hasFiles: detail.files.length > 0 }
  }
  async draft(id: string): Promise<Detail> {
    const raw = (await this.read(z.object({ message: full }), '/drafts/' + enc(id) + '?format=raw')).message
    const detail = await readMime(raw.raw)
    return { ...this.summary(raw, id), ...detail, hasFiles: detail.files.length > 0 }
  }
  async save(d: Draft, parent?: Detail, prior?: Detail) {
    const raw = await mime(d, parent, prior)
    const threadId = prior?.thread ?? (d.kind.startsWith('reply') ? parent?.thread : undefined)
    const saved = await this.read(created, '/drafts' + (d.draftId ? '/' + enc(d.draftId) : ''), {
      method: d.draftId ? 'PUT' : 'POST',
      body: { message: { raw, threadId } },
    })
    return this.draft(saved.id)
  }
  async discard(id: string) {
    await this.request('/drafts/' + enc(id), { method: 'DELETE' })
  }
  async send(id: string) {
    return (await this.read(created, '/drafts/send', { method: 'POST', body: { id } })).id
  }
  async update(m: Message, x: Action) {
    const path = '/messages/' + enc(m.id)
    if (x.type === 'trash' || (x.type === 'restore' && m.folder === 'trash'))
      await this.request(path + (x.type === 'trash' ? '/trash' : '/untrash'), { method: 'POST' })
    if (x.type !== 'trash') {
      const addLabelIds: string[] = [],
        removeLabelIds: string[] = []
      if (x.type === 'archive') removeLabelIds.push('INBOX')
      if (x.type === 'restore') {
        addLabelIds.push('INBOX')
        if (m.folder === 'junk') removeLabelIds.push('SPAM')
      }
      if (x.type === 'star' || x.type === 'read' || x.type === 'tag') {
        const add = x.type === 'read' ? !x.value : x.value
        ;(add ? addLabelIds : removeLabelIds).push(
          x.type === 'tag' ? x.id : x.type === 'star' ? 'STARRED' : 'UNREAD',
        )
      }
      if (x.type === 'move') throw new MailError('unsupported', 'Use labels with Gmail.')
      await this.request(path + '/modify', { method: 'POST', body: { addLabelIds, removeLabelIds } })
    }
    return this.metadata(m.id)
  }
  async sync() {
    const { a, db } = this,
      c = a.checkpoints
    if (!c.history || Number(c.settings || 0) < Date.now() - 3600000) {
      a.collections = (await this.read(labels, '/labels')).labels
        .filter((l) => l.type === 'user')
        .map((l) => ({ id: l.id, name: l.name, kind: 'label' }))
      const { sendAs } = await this.read(senders, '/settings/sendAs')
      a.aliases = Array.from(
        new Set([
          a.email,
          ...sendAs
            .filter((s) => s.isPrimary || s.verificationStatus === 'accepted')
            .map((s) => s.sendAsEmail),
        ]),
      )
      c.settings = String(Date.now())
    }
    const start = c.history || (await this.read(z.object({ historyId: z.string() }), '/profile')).historyId
    c.history = start
    const changed = new Set<string>()
    let finalHistory = start
    let more: string | undefined
    try {
      do {
        const path: string = '/history?startHistoryId=' + enc(start) + (more ? '&pageToken=' + enc(more) : '')
        const info = await this.read(changes, path)
        for (const change of info.history) for (const m of change.messages) changed.add(m.id)
        more = info.nextPageToken
        finalHistory = info.historyId
      } while (more)
    } catch (e) {
      if (!(e instanceof MailError && e.status === 404)) throw e
      a.checkpoints = {}
      a.partial = true
      db.transaction(() => {
        for (const m of db.list(a)) db.drop(a, m.id)
        db.save(a)
      })
      return this.syncFresh()
    }
    let next: string | undefined
    if (!c.complete) {
      const page = await this.read(
        list,
        '/messages?includeSpamTrash=true&maxResults=35' + (c.page ? '&pageToken=' + enc(c.page) : ''),
      )
      for (const row of page.messages) changed.add(row.id)
      next = page.nextPageToken
    }
    const rows = [...changed]
    for (let i = 0; i < rows.length; i += 4) {
      const results = await Promise.allSettled(
        rows.slice(i, i + 4).map(async (id) => {
          try {
            db.put(a, await this.metadata(id))
          } catch (e) {
            if (e instanceof MailError && e.status === 404) db.drop(a, id)
            else throw e
          }
        }),
      )
      const failed = results.find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
    }
    c.history = finalHistory
    if (next) c.page = next
    else c.complete = '1'
    a.partial = !c.complete
  }
  private async syncFresh(): Promise<void> {
    // A reset starts a fresh baseline on the next worker pass.
    this.a.error = 'Refreshing expired history.'
  }
  async find(term: string) {
    const data = await this.read(list, '/messages?maxResults=35&q=' + enc(term))
    const items: Message[] = []
    for (const { id } of data.messages) items.push(await this.metadata(id))
    return { items, partial: !!data.nextPageToken }
  }
  async thread(thread: string) {
    const found = z.object({ messages: z.array(message).default([]) })
    const { messages } = await this.read(found, '/threads/' + enc(thread) + '?format=metadata')
    return messages.map((m) => this.summary(m))
  }
}
