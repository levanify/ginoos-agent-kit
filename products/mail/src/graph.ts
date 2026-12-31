import { z } from 'zod'
import { Remote } from './auth.ts'
import {
  MailError,
  type Address,
  type Message,
  type Detail,
  type Action,
  type Draft,
  type FilePart,
} from './sdk.ts'
import { safe, plain, escapeText, nameOf, typeOf } from './content.ts'
import { conflict, type Local } from './store.ts'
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
const text = z.string().nullish()
const flag = z.boolean().nullish()
const person = z.object({ emailAddress: z.object({ address: text, name: text }).nullish() }).nullish()
const people = z.array(person).nullish()
const message = z.object({
  id: z.string(),
  conversationId: text,
  receivedDateTime: text,
  lastModifiedDateTime: text,
  subject: text,
  bodyPreview: text,
  from: person,
  toRecipients: people,
  ccRecipients: people,
  bccRecipients: people,
  replyTo: people,
  isRead: flag,
  flag: z.object({ flagStatus: text }).nullish(),
  categories: z.array(z.string()).nullish(),
  parentFolderId: text,
  hasAttachments: flag,
  isDraft: flag,
  changeKey: text,
  internetMessageId: text,
})
type Raw = z.infer<typeof message>
const full = message.extend({ body: z.object({ contentType: text, content: text }).nullish() })
const attachment = z.object({
  '@odata.type': text,
  id: z.string(),
  name: text,
  contentType: text,
  contentBytes: text,
  isInline: flag,
  contentId: text,
})
const mailFolder = z.object({ id: z.string(), displayName: text, childFolderCount: z.number().nullish() })
const created = z.object({ id: z.string() })
const change = z.union([
  z.object({ id: z.string(), '@removed': z.unknown().nonoptional() }),
  message.extend({ '@odata.etag': text }),
])
const pageOf = <T>(row: z.ZodType<T>) =>
  z.object({
    value: z.array(row),
    '@odata.nextLink': z.string().optional(),
    '@odata.deltaLink': z.string().optional(),
  })
const address = (p: z.infer<typeof person>): Address => ({
  email: p?.emailAddress?.address ?? '',
  name: p?.emailAddress?.name ?? undefined,
})
const list = (all: z.infer<typeof people>) => (all ?? []).map(address)
const personOf = ({ email, name }: Address) => ({ emailAddress: { address: email, name } })
/** A stored message as Outlook would say it, so that what a change does not name can come from here. */
const stored = (m: Message): Required<Raw> => ({
  id: m.id,
  conversationId: m.thread,
  receivedDateTime: new Date(m.date).toISOString(),
  lastModifiedDateTime: new Date(m.date).toISOString(),
  subject: m.subject,
  bodyPreview: m.preview,
  from: personOf(m.from),
  toRecipients: m.to.map(personOf),
  ccRecipients: m.cc.map(personOf),
  bccRecipients: m.bcc.map(personOf),
  replyTo: m.replyTo.map(personOf),
  isRead: !m.unread,
  flag: { flagStatus: m.starred ? 'flagged' : 'notFlagged' },
  categories: m.tags.filter((t) => t.startsWith('cat:')).map((t) => t.slice(4)),
  parentFolderId: m.tags.find((t) => !t.startsWith('cat:')),
  hasAttachments: m.hasFiles,
  isDraft: !!m.draftId,
  changeKey: m.revision,
  internetMessageId: m.internetId,
})
/** Outlook names these for every message. A change without one of them names only what changed. */
const whole = (m: Raw) =>
  ![m.conversationId, m.receivedDateTime, m.parentFolderId, m.isDraft].includes(undefined)
const recipients = (values: string[]) => values.map((address) => ({ emailAddress: { address } }))
export class Graph extends Remote {
  summary(m: Raw): Message {
    const folder = m.parentFolderId ? this.a.folders[m.parentFolderId] : undefined
    return {
      accountId: this.a.id,
      id: m.id,
      thread: m.conversationId ?? m.id,
      date: Date.parse((m.isDraft ? m.lastModifiedDateTime : m.receivedDateTime) ?? '') || 0,
      revision: m.changeKey ?? '',
      folder: folder ?? (m.isDraft ? 'drafts' : 'other'),
      unread: !m.isRead,
      starred: m.flag?.flagStatus === 'flagged',
      tags: [...(m.parentFolderId ? [m.parentFolderId] : []), ...(m.categories ?? []).map((c) => 'cat:' + c)],
      subject: m.subject ?? '',
      preview: m.bodyPreview ?? '',
      from: m.from ? address(m.from) : { email: this.a.email },
      to: list(m.toRecipients),
      cc: list(m.ccRecipients),
      bcc: list(m.bccRecipients),
      replyTo: list(m.replyTo),
      draftId: m.isDraft ? m.id : undefined,
      internetId: m.internetMessageId ?? undefined,
      hasFiles: !!m.hasAttachments,
    }
  }
  async pages<T>(row: z.ZodType<T>, path: string) {
    const rows: T[] = []
    for (let next: string | undefined = path; next;) {
      const page: z.infer<ReturnType<typeof pageOf<T>>> = await this.read(pageOf(row), next)
      rows.push(...page.value)
      next = page['@odata.nextLink']
    }
    return rows
  }
  async metadata(id: string) {
    return this.summary(await this.read(message, '/messages/' + enc(id) + '?$select=' + fields))
  }
  async open(id: string): Promise<Detail> {
    const path = '/messages/' + enc(id)
    const m = await this.read(full, path + '?$select=' + fields + ',body')
    const body = m.body?.content ?? ''
    const isHtml = m.body?.contentType?.toLowerCase() === 'html',
      html = isHtml ? safe(body) : ''
    const files: FilePart[] = [],
      omitted: string[] = []
    if (m.hasAttachments || /cid:/i.test(html)) {
      for (const f of await this.pages(attachment, path + '/attachments')) {
        if (f['@odata.type'] !== '#microsoft.graph.fileAttachment' || typeof f.contentBytes !== 'string') {
          if (m.isDraft)
            throw new MailError(
              'unsupported',
              'This draft has an embedded item or a cloud reference. Edit it in Outlook.',
            )
          omitted.push(nameOf(f.name))
          continue
        }
        files.push({
          remoteId: f.id,
          data: f.contentBytes,
          size: Buffer.from(f.contentBytes, 'base64').length,
          name: nameOf(f.name),
          type: typeOf(f.contentType),
          cid: (f.isInline && f.contentId) || undefined,
        })
      }
    }
    const text = isHtml ? plain(html) : body
    return { ...this.summary(m), files, html, text, omitted: omitted.length ? omitted : undefined }
  }
  async draft(id: string) {
    const m = await this.open(id)
    if (!m.draftId) throw conflict()
    return m
  }
  async upload(path: string, file: FilePart) {
    if (file.size < 3000000) {
      await this.request(path + '/attachments', {
        method: 'POST',
        body: {
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: file.name,
          contentType: file.type,
          contentBytes: file.data,
          isInline: !!file.cid,
          contentId: file.cid,
        },
      })
      return
    }
    const session = await this.read(
      z.object({ uploadUrl: z.string() }),
      path + '/attachments/createUploadSession',
      {
        method: 'POST',
        body: {
          AttachmentItem: {
            attachmentType: 'file',
            name: file.name,
            size: file.size,
            contentType: file.type,
            isInline: !!file.cid,
            contentId: file.cid,
          },
        },
      },
    )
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
      const headers = {
        'Content-Type': 'application/octet-stream',
        'Content-Range': 'bytes ' + offset + '-' + (offset + chunk.length - 1) + '/' + data.length,
      }
      const res = await this.auth.fetch(url, { method: 'PUT', headers, body: chunk }, 30000)
      if (!res.ok)
        throw new MailError('upload', 'Upload interrupted. Reopen the provider draft before continuing.')
    }
  }
  /** The message that a copy of a draft answers, because Outlook takes a conversation only from a message. */
  private async lastOf({ id, thread }: NonNullable<Draft['copyOf']>) {
    const others = (await this.thread(thread)).filter((m) => !m.draftId && m.id !== id)
    return others.sort((x, y) => x.date - y.date).at(-1)?.id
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
    if (!id && d.kind === 'forward' && parent?.omitted)
      throw new MailError(
        'unsupported',
        'This message has an attached item or a cloud file. Forward it in Outlook.',
      )
    const from = id ? undefined : (parent?.id ?? (d.copyOf && (await this.lastOf(d.copyOf))))
    if (from) {
      const op =
        d.kind === 'replyAll' ? 'createReplyAll' : d.kind === 'forward' ? 'createForward' : 'createReply'
      id = (await this.read(created, '/messages/' + enc(from) + '/' + op, { method: 'POST', body: {} })).id
      prior = await this.draft(id)
    }
    if (!id) id = (await this.read(created, '/messages', { method: 'POST', body })).id
    else
      await this.request('/messages/' + enc(id), {
        method: 'PATCH',
        body,
        headers: prior ? { 'If-Match': 'W/"' + prior.revision + '"' } : {},
      })
    const path = '/messages/' + enc(id)
    const existing = prior?.files ?? []
    for (const f of d.files)
      if (!f.remoteId || !existing.some((o) => o.remoteId === f.remoteId)) await this.upload(path, f)
    for (const { remoteId } of existing)
      if (remoteId && !d.files.some((o) => o.remoteId === remoteId))
        await this.request(path + '/attachments/' + enc(remoteId), { method: 'DELETE' })
    return this.draft(id)
  }
  async discard(id: string) {
    await this.request('/messages/' + enc(id), { method: 'DELETE' })
  }
  async send(id: string) {
    await this.request('/messages/' + enc(id) + '/send', { method: 'POST' })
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
      return this.summary(
        await this.read(message, path + '/move', { method: 'POST', body: { destinationId } }),
      )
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
    return this.summary(
      await this.read(message, path, {
        method: 'PATCH',
        body: patch,
        headers: { 'If-Match': 'W/"' + m.revision + '"' },
      }),
    )
  }
  async find(term: string) {
    const page = await this.read(
      pageOf(message),
      '/messages?$top=35&$select=' + fields + '&$search=' + enc(JSON.stringify(term)),
    )
    return {
      items: page.value.map((m) => this.summary(m)),
      partial: !!page['@odata.nextLink'] || page.value.length >= 35,
    }
  }
  async thread(id: string) {
    return (
      await this.pages(
        message,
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
      const lookup: Local['folders'] = {}
      for (const [name, folder] of Object.entries(folders)) {
        try {
          lookup[(await this.read(created, '/mailFolders/' + name + '?$select=id')).id] = folder
        } catch (e) {
          if (!(e instanceof MailError && e.status === 404)) throw e
        }
      }
      const all = await this.pages(
        mailFolder,
        '/mailFolders?$top=100&$select=id,displayName,childFolderCount',
      )
      for (const f of all)
        if (f.childFolderCount)
          all.push(
            ...(await this.pages(
              mailFolder,
              '/mailFolders/' + enc(f.id) + '/childFolders?$top=100&$select=id,displayName,childFolderCount',
            )),
          )
      a.collections = all
        .filter((f) => !lookup[f.id])
        .map((f) => ({ id: f.id, name: f.displayName ?? '', kind: 'folder' }))
      for (const f of all) lookup[f.id] ??= 'other'
      for (const id of Object.keys(a.folders))
        if (!lookup[id]) {
          delete c[id]
          for (const m of await db.list(a)) if (m.tags.includes(id)) await db.drop(a, m.id)
        }
      a.folders = lookup
      a.aliases = [a.email]
      c.settings = String(Date.now())
    }
    const cats = new Set<string>()
    for (const folder of Object.keys(a.folders)) {
      const path = c[folder] || '/mailFolders/' + enc(folder) + '/messages/delta?$select=' + fields
      let page: z.infer<ReturnType<typeof pageOf<z.infer<typeof change>>>>
      try {
        page = await this.read(pageOf(change), path, {
          headers: { Prefer: 'IdType="ImmutableId", odata.maxpagesize=50' },
        })
      } catch (e) {
        if (!(e instanceof MailError && [404, 410].includes(e.status))) throw e
        delete c[folder]
        delete c.settings
        await db.doubt(
          a,
          (await db.list(a)).filter((m) => m.tags.includes(folder)),
        )
        continue
      }
      const unknown: string[] = []
      for (const row of page.value) {
        if ('@removed' in row) {
          if ((await db.find(a, row.id))?.tags.includes(folder)) await db.drop(a, row.id)
        } else {
          for (const cat of row.categories ?? []) cats.add(cat)
          const known = await db.find(a, row.id)
          // Without the new version every later change of the message would be refused.
          const changeKey = row.changeKey ?? /^(?:W\/)?"(.+)"$/.exec(row['@odata.etag'] ?? '')?.[1]
          if (changeKey && known) await db.put(a, this.summary({ ...stored(known), ...row, changeKey }))
          else if (changeKey && whole(row)) await db.put(a, this.summary({ ...row, changeKey }))
          else unknown.push(row.id)
        }
      }
      await this.take(unknown)
      if (page['@odata.deltaLink'])
        for (const m of await db.doubted(a)) if (m.tags.includes(folder)) await db.drop(a, m.id)
      const next = page['@odata.nextLink'] || page['@odata.deltaLink']
      if (next) c[folder] = next
      else delete c[folder]
    }
    await this.take(a.missed ?? [])
    for (const m of await db.list(a)) for (const t of m.tags) if (t.startsWith('cat:')) cats.add(t.slice(4))
    for (const name of cats)
      if (!a.collections.some((x) => x.id === 'cat:' + name))
        a.collections.push({ kind: 'category', name, id: 'cat:' + name })
    a.partial = Object.keys(a.folders).some((id) => !/deltatoken/i.test(c[id] ?? ''))
  }
}
