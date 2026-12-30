import parser from 'nodemailer/lib/addressparser'
import { Remote } from './auth.ts'
import { MailError, type Message, type Detail, type Draft, type Action, type Folder } from './sdk.ts'
import { readMime, mime } from './content.ts'
import { missing } from './store.ts'
const enc = encodeURIComponent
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
  summary(raw: any, draftId?: string): Message {
    const head = (n: string): string =>
      raw.payload?.headers?.find((h: any) => h.name.toLowerCase() === n)?.value ?? ''
    const addrs = (n: string) =>
      parser(head(n), { flatten: true }).map((x) => ({ email: x.address, name: x.name }))
    const tags: string[] = raw.labelIds ?? []
    const attached = (p: any): boolean => !!(p?.filename || p?.parts?.some(attached))
    return {
      accountId: this.a.id,
      id: raw.id,
      revision: raw.id,
      thread: raw.threadId,
      date: Number(raw.internalDate),
      preview: raw.snippet ?? '',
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
    const raw = await this.request('/messages/' + enc(id) + '?format=metadata')
    return this.summary(raw)
  }
  async open(id: string): Promise<Detail> {
    const raw = await this.request('/messages/' + enc(id) + '?format=raw')
    const main = this.summary(raw)
    if (main.folder === 'drafts') {
      let page = ''
      do {
        const data = await this.request('/drafts?maxResults=500' + (page ? '&pageToken=' + enc(page) : ''))
        main.draftId = data.drafts?.find((d: any) => d.message.id === id)?.id
        page = data.nextPageToken
      } while (!main.draftId && page)
      if (!main.draftId) throw missing()
    }
    const detail = await readMime(raw.raw)
    return { ...main, ...detail, hasFiles: detail.files.length > 0 }
  }
  async draft(id: string): Promise<Detail> {
    const raw = (await this.request('/drafts/' + enc(id) + '?format=raw')).message
    const detail = await readMime(raw.raw)
    return { ...this.summary(raw, id), ...detail, hasFiles: detail.files.length > 0 }
  }
  async save(d: Draft, parent?: Detail, prior?: Detail) {
    const raw = await mime(d, parent, prior)
    const threadId = prior?.thread ?? (d.kind.startsWith('reply') ? parent?.thread : undefined)
    const saved = await this.request(
      '/drafts' + (d.draftId ? '/' + enc(d.draftId) : ''),
      d.draftId ? 'PUT' : 'POST',
      { message: { raw, threadId } },
    )
    return this.draft(saved.id)
  }
  async discard(id: string) {
    await this.request('/drafts/' + enc(id), 'DELETE')
  }
  async send(id: string) {
    const sent = await this.request('/drafts/send', 'POST', { id })
    return sent.id as string
  }
  async update(m: Message, x: Action) {
    const path = '/messages/' + enc(m.id)
    if (x.type === 'trash' || (x.type === 'restore' && m.folder === 'trash'))
      await this.request(path + (x.type === 'trash' ? '/trash' : '/untrash'), 'POST')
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
      await this.request(path + '/modify', 'POST', { addLabelIds, removeLabelIds })
    }
    return this.metadata(m.id)
  }
  async sync() {
    const { a, db } = this,
      c = a.checkpoints
    if (!c.history || Number(c.settings || 0) < Date.now() - 3600000) {
      const labels = await this.request('/labels')
      a.collections = (labels.labels ?? [])
        .filter((l: any) => l.type === 'user')
        .map((l: any) => ({ id: l.id, name: l.name, kind: 'label' }))
      const aliases = await this.request('/settings/sendAs')
      a.aliases = Array.from(
        new Set<string>([
          a.email,
          ...(aliases.sendAs ?? [])
            .filter((s: any) => s.isPrimary || s.verificationStatus === 'accepted')
            .map((s: any) => s.sendAsEmail),
        ]),
      )
      c.settings = String(Date.now())
    }
    if (!c.history) c.history = (await this.request('/profile')).historyId
    const ids = new Set<string>()
    let finalHistory = c.history
    let more = ''
    try {
      do {
        const info = await this.request(
          '/history?startHistoryId=' + enc(c.history) + (more ? '&pageToken=' + enc(more) : ''),
        )
        for (const change of info.history ?? []) for (const m of change.messages ?? []) ids.add(m.id)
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
    let next = c.page
    if (!c.complete) {
      const list = await this.request(
        '/messages?includeSpamTrash=true&maxResults=35' + (c.page ? '&pageToken=' + enc(c.page) : ''),
      )
      for (const row of list.messages ?? []) ids.add(row.id)
      next = list.nextPageToken
    }
    const rows = [...ids]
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
    const data = await this.request('/messages?maxResults=35&q=' + enc(term))
    const items: Message[] = []
    for (const { id } of data.messages ?? []) items.push(await this.metadata(id))
    return { items, partial: !!data.nextPageToken }
  }
  async thread(thread: string) {
    const r = await this.request('/threads/' + enc(thread) + '?format=metadata')
    return (r.messages ?? []).map((m: any) => this.summary(m)) as Message[]
  }
}
