import { Remote } from './auth.ts'
import {
  MailError,
  type Message,
  type Detail,
  type Action,
  type Draft,
  type FilePart,
  type Folder,
} from './sdk.ts'
import { safe, plain, escapeText } from './content.ts'
import { conflict } from './store.ts'
const fields =
  'id,conversationId,receivedDateTime,lastModifiedDateTime,subject,bodyPreview,from,toRecipients,ccRecipients,bccRecipients,replyTo,isRead,flag,categories,parentFolderId,hasAttachments,isDraft,changeKey,internetMessageId'
const enc = encodeURIComponent
const folders = {
  inbox: 'inbox',
  sentitems: 'sent',
  drafts: 'drafts',
  archive: 'archive',
  deleteditems: 'trash',
  junkemail: 'junk',
} as const
const list = (addresses: any[]) =>
  (addresses ?? []).map(({ emailAddress: e }) => ({ email: e.address, name: e.name }))
const recipients = (values: string[]) => values.map((address) => ({ emailAddress: { address } }))
export class Graph extends Remote {
  summary(m: any): Message {
    const folder = (this.a.folders[m.parentFolderId] ?? (m.isDraft ? 'drafts' : 'other')) as Folder
    return {
      accountId: this.a.id,
      id: m.id,
      thread: m.conversationId ?? m.id,
      date: Date.parse(m.isDraft ? m.lastModifiedDateTime : m.receivedDateTime) || 0,
      revision: m.changeKey,
      folder,
      unread: !m.isRead,
      starred: m.flag?.flagStatus === 'flagged',
      tags: [m.parentFolderId, ...(m.categories ?? []).map((c: string) => 'cat:' + c)],
      subject: m.subject ?? '',
      preview: m.bodyPreview ?? '',
      from: list(m.from ? [m.from] : [])[0] ?? { email: this.a.email },
      to: list(m.toRecipients),
      cc: list(m.ccRecipients),
      bcc: list(m.bccRecipients),
      replyTo: list(m.replyTo),
      draftId: m.isDraft ? m.id : undefined,
      internetId: m.internetMessageId,
      hasFiles: m.hasAttachments,
    }
  }
  async pages(path: string) {
    const rows: any[] = []
    while (path) {
      const page = await this.request(path)
      rows.push(...page.value)
      path = page['@odata.nextLink']
    }
    return rows
  }
  async metadata(id: string) {
    return this.summary(await this.request('/messages/' + enc(id) + '?$select=' + fields))
  }
  async open(id: string): Promise<Detail> {
    const path = '/messages/' + enc(id)
    const m = await this.request(path + '?$select=' + fields + ',body')
    const html = m.body?.contentType?.toLowerCase() === 'html' ? safe(m.body.content) : ''
    const files: FilePart[] = []
    if (m.hasAttachments || /cid:/i.test(html)) {
      for (const f of await this.pages(path + '/attachments')) {
        if (f['@odata.type'] !== '#microsoft.graph.fileAttachment' || typeof f.contentBytes !== 'string') {
          if (m.isDraft)
            throw new MailError(
              'unsupported',
              'This draft has an embedded item or a cloud reference. Edit it in Outlook.',
            )
          continue
        }
        files.push({
          remoteId: f.id,
          data: f.contentBytes,
          size: Buffer.from(f.contentBytes, 'base64').length,
          name: f.name,
          type: f.contentType || 'application/octet-stream',
          cid: f.isInline ? f.contentId : undefined,
        })
      }
    }
    return { ...this.summary(m), files, html, text: html ? plain(html) : (m.body?.content ?? '') }
  }
  async draft(id: string) {
    const m = await this.open(id)
    if (!m.draftId) throw conflict()
    return m
  }
  async upload(path: string, file: FilePart) {
    if (file.size < 3000000) {
      await this.request(path + '/attachments', 'POST', {
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: file.name,
        contentType: file.type,
        contentBytes: file.data,
        isInline: !!file.cid,
        contentId: file.cid,
      })
      return
    }
    const session = await this.request(path + '/attachments/createUploadSession', 'POST', {
      AttachmentItem: { attachmentType: 'file', name: file.name, size: file.size, contentType: file.type },
    })
    const url = new URL(session.uploadUrl)
    if (
      url.protocol !== 'https:' ||
      !/(^|\.)(outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com|graph\.microsoft\.com)$/.test(
        url.hostname,
      )
    )
      throw new MailError('upload', 'Unrecognized upload destination.')
    const data = Buffer.from(file.data, 'base64')
    for (let offset = 0; offset < data.length; offset += 3276800) {
      const chunk = data.subarray(offset, offset + 3276800)
      const res = await (this.auth.config.fetch ?? fetch)(url, {
        method: 'PUT',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes ' + offset + '-' + (offset + chunk.length - 1) + '/' + data.length,
        },
        body: chunk,
      })
      if (!res.ok)
        throw new MailError('upload', 'Upload interrupted. Reopen the provider draft before continuing.')
    }
  }
  async save(d: Draft, parent?: Detail, prior?: Detail) {
    let id = d.draftId
    const body = {
      subject: d.subject,
      body: { contentType: 'HTML', content: d.html ? safe(d.html) : escapeText(d.text) },
      toRecipients: recipients(d.to),
      ccRecipients: recipients(d.cc),
      bccRecipients: recipients(d.bcc),
    }
    if (!id && parent) {
      const op =
        d.kind === 'replyAll' ? 'createReplyAll' : d.kind === 'reply' ? 'createReply' : 'createForward'
      const created = await this.request('/messages/' + enc(parent.id) + '/' + op, 'POST', {})
      id = created.id
      prior = await this.draft(id!)
    }
    if (!id) id = (await this.request('/messages', 'POST', body)).id
    else
      await this.request(
        '/messages/' + enc(id),
        'PATCH',
        body,
        prior ? { 'If-Match': 'W/"' + prior.revision + '"' } : {},
      )
    const path = '/messages/' + enc(id!)
    const existing = prior?.files ?? []
    for (const f of d.files)
      if (!f.remoteId || !existing.some((o) => o.remoteId === f.remoteId)) await this.upload(path, f)
    for (const f of existing)
      if (!d.files.some((o) => o.remoteId === f.remoteId))
        await this.request(path + '/attachments/' + enc(f.remoteId!), 'DELETE')
    return this.draft(id!)
  }
  async discard(id: string) {
    await this.request('/messages/' + enc(id), 'DELETE')
  }
  async send(id: string) {
    await this.request('/messages/' + enc(id) + '/send', 'POST')
    return id
  }
  async update(m: Message, x: Action) {
    const path = '/messages/' + enc(m.id)
    if (x.type === 'move' || x.type === 'archive' || x.type === 'trash' || x.type === 'restore') {
      const destinationId =
        x.type === 'move'
          ? x.id
          : x.type === 'archive'
            ? 'archive'
            : x.type === 'trash'
              ? 'deleteditems'
              : 'inbox'
      return this.summary(await this.request(path + '/move', 'POST', { destinationId }))
    }
    const categories = m.tags.filter((t) => t.startsWith('cat:'))
    const patch =
      x.type === 'tag'
        ? {
            categories: (x.value
              ? [...new Set([...categories, x.id])]
              : categories.filter((t) => t !== x.id)
            ).map((t) => t.slice(4)),
          }
        : x.type === 'read'
          ? { isRead: x.value }
          : { flag: { flagStatus: 'value' in x && x.value ? 'flagged' : 'notFlagged' } }
    return this.summary(await this.request(path, 'PATCH', patch, { 'If-Match': 'W/"' + m.revision + '"' }))
  }
  async find(term: string) {
    const page = await this.request(
      '/messages?$top=35&$select=' + fields + '&$search=' + enc(JSON.stringify(term)),
    )
    return {
      items: page.value.map((m: any) => this.summary(m)) as Message[],
      partial: !!page['@odata.nextLink'] || page.value.length >= 35,
    }
  }
  async thread(id: string) {
    return (
      await this.pages(
        '/messages?$select=' +
          fields +
          '&$filter=' +
          enc("conversationId eq '" + id.replaceAll("'", "''") + "'"),
      )
    ).map((m) => this.summary(m))
  }
  async sync() {
    const { a, db } = this,
      c = a.checkpoints
    if (!c.settings || Number(c.settings) < Date.now() - 3600000) {
      const lookup: Record<string, string> = {}
      for (const [name, folder] of Object.entries(folders)) {
        try {
          const r = await this.request('/mailFolders/' + name + '?$select=id')
          lookup[r.id] = folder
        } catch (e) {
          if (!(e instanceof MailError && e.status === 404)) throw e
        }
      }
      const all = await this.pages('/mailFolders?$top=100&$select=id,displayName,childFolderCount')
      for (const f of all)
        if (f.childFolderCount)
          all.push(
            ...(await this.pages(
              '/mailFolders/' + enc(f.id) + '/childFolders?$top=100&$select=id,displayName,childFolderCount',
            )),
          )
      a.collections = all
        .filter((f) => !lookup[f.id])
        .map((f) => ({ id: f.id, name: f.displayName, kind: 'folder' }))
      for (const f of all) lookup[f.id] ??= 'other'
      for (const id of Object.keys(a.folders))
        if (!lookup[id]) {
          delete c[id]
          for (const m of db.list(a)) if (m.tags.includes(id)) db.drop(a, m.id)
        }
      a.folders = lookup
      c.settings = String(Date.now())
    }
    const cats = new Set<string>()
    for (const folder of Object.keys(a.folders)) {
      const path = c[folder] || '/mailFolders/' + enc(folder) + '/messages/delta?$select=' + fields
      let page
      try {
        page = await this.request(path, 'GET', undefined, {
          Prefer: 'IdType="ImmutableId", odata.maxpagesize=50',
        })
      } catch (e) {
        if (!(e instanceof MailError && [404, 410].includes(e.status))) throw e
        delete c[folder]
        delete c.settings
        for (const m of db.list(a)) if (m.tags.includes(folder)) db.drop(a, m.id)
        continue
      }
      for (const row of page.value) {
        if (row['@removed']) {
          try {
            if (db.get(a, row.id).tags.includes(folder)) db.drop(a, row.id)
          } catch {}
        } else {
          for (const cat of row.categories ?? []) cats.add(cat)
          db.put(a, this.summary(row))
        }
      }
      c[folder] = page['@odata.nextLink'] || page['@odata.deltaLink']
    }
    for (const m of db.list(a)) for (const t of m.tags) if (t.startsWith('cat:')) cats.add(t.slice(4))
    for (const name of cats)
      if (!a.collections.some((x) => x.id === 'cat:' + name))
        a.collections.push({ kind: 'category', name, id: 'cat:' + name })
    a.partial = Object.keys(a.folders).some(
      (id) => !c[id] || (!c[id].includes('deltatoken') && !c[id].includes('deltaToken')),
    )
  }
}
