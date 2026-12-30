import sanitize from 'sanitize-html'
import MailComposer from 'nodemailer/lib/mail-composer'
import { simpleParser, type AddressObject } from 'mailparser'
import { MailError, type Detail, type Draft, type Address, type Message } from './sdk.ts'
import { createHash } from 'node:crypto'
export const revision = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function safe(html: string) {
  return sanitize(html, {
    allowedTags: [
      'p',
      'div',
      'br',
      'b',
      'i',
      'strong',
      'em',
      'ul',
      'ol',
      'li',
      'blockquote',
      'a',
      'span',
      'hr',
      'table',
      'tbody',
      'thead',
      'tr',
      'td',
      'th',
      'h1',
      'h2',
      'h3',
      'h4',
      'code',
      'pre',
      'u',
      's',
      'img',
    ],
    allowedAttributes: { a: ['href', 'rel', 'target'], img: ['alt', 'src'] },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
    allowedSchemesByTag: { img: ['cid'] },
    transformTags: {
      a: sanitize.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer nofollow' }),
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !/^cid:[a-z0-9._@+-]+$/i.test(frame.attribs.src || ''),
  })
}
export function escapeText(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '<br>')
}
export const plain = (html: string) =>
  sanitize(html.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n'), { allowedTags: [], allowedAttributes: {} })
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
export const mediaType = /^[\w.+-]+\/[\w.+-]+$/
const words = (named: unknown) => (typeof named === 'string' ? named : '')
/** A sender may name any type for a file, or none, and a draft accepts only a real one. */
export function typeOf(named: unknown) {
  const type = words(named).split(';')[0]?.trim() ?? ''
  return mediaType.test(type) ? type : 'application/octet-stream'
}
/** The same for its name. */
export function nameOf(named: unknown) {
  const name = words(named)
    .replace(/\p{Cc}+/gu, ' ')
    .trim()
    .slice(0, 255)
  return ['', '.', '..'].includes(name) ? 'Attachment' : name
}
export function checkFiles(draft: Draft) {
  let size = 0
  for (const f of draft.files) {
    if (!/^[a-z0-9+/]*={0,2}$/i.test(f.data) || Buffer.from(f.data, 'base64').length !== f.size)
      throw new MailError('file', 'Invalid attachment.')
    size += f.size
  }
  if (size > 25_000_000) throw new MailError('size', 'Attachments exceed 25 MB.')
}
export async function mime(d: Draft, parent?: Message, prior?: Detail) {
  const replying = d.kind === 'reply' || d.kind === 'replyAll'
  const target = replying ? parent?.internetId : undefined
  const kept = (prior ?? d.copyOf)?.references
  const references = target ? [...(parent?.references ?? []), target] : kept
  const compiled = new MailComposer({
    from: d.from,
    to: d.to,
    cc: d.cc,
    bcc: d.bcc,
    subject: d.subject,
    text: d.text,
    html: d.html ? safe(d.html) : undefined,
    inReplyTo: target ?? kept?.at(-1),
    references,
    attachments: d.files.map((f) => ({
      filename: f.name,
      contentType: f.type,
      content: Buffer.from(f.data, 'base64'),
      cid: f.cid || undefined,
    })),
    disableFileAccess: true,
    disableUrlAccess: true,
  }).compile()
  compiled.keepBcc = true
  const raw = await compiled.build()
  if (raw.length > 36700160) throw new MailError('size', 'Encoded message is too large for Gmail.')
  return raw.toString('base64url')
}
export const addresses = (value: AddressObject | AddressObject[] | undefined): Address[] =>
  [value ?? []].flat().flatMap((a) => a.value.map((x) => ({ name: x.name, email: x.address ?? '' })))
export async function readMime(raw: string) {
  const m = await simpleParser(Buffer.from(raw, 'base64url'), { skipImageLinks: true, skipHtmlToText: false })
  return {
    from: addresses(m.from)[0] ?? { email: '' },
    to: addresses(m.to),
    cc: addresses(m.cc),
    bcc: addresses(m.bcc),
    replyTo: addresses(m.replyTo),
    subject: m.subject ?? '',
    text: m.text ?? '',
    html: safe(m.html || ''),
    files: m.attachments.map((f) => ({
      name: nameOf(f.filename),
      type: typeOf(f.contentType),
      data: f.content.toString('base64'),
      size: f.content.length,
      cid: f.cid || undefined,
    })),
    internetId: m.messageId,
    references: m.references ? [m.references].flat() : m.inReplyTo ? [m.inReplyTo] : [],
  }
}
