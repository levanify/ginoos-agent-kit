export type Provider = 'gmail' | 'outlook'
export type Folder = 'inbox' | 'archive' | 'sent' | 'trash' | 'drafts' | 'junk' | 'other'
export type Address = { email: string; name?: string }
export type Collection = { id: string; name: string; kind: 'label' | 'folder' | 'category' }
export type Account = {
  id: string
  provider: Provider
  email: string
  name: string
  signature: string
  demo: boolean
  collections: Collection[]
  aliases: string[]
  synced: number
  error?: string
  partial?: boolean
  pushError?: boolean
}
export type FilePart = {
  name: string
  type: string
  size: number
  data: string
  cid?: string
  remoteId?: string
}
export type Message = {
  accountId: string
  id: string
  thread: string
  revision: string
  date: number
  from: Address
  to: Address[]
  cc: Address[]
  bcc: Address[]
  replyTo: Address[]
  subject: string
  preview: string
  folder: Folder
  unread: boolean
  starred: boolean
  tags: string[]
  hasFiles: boolean
  draftId?: string
  internetId?: string
  references?: string[]
}
export type Detail = Message & { text: string; html: string; files: FilePart[] }
export type Draft = {
  draftId?: string
  revision?: string
  kind: 'new' | 'reply' | 'replyAll' | 'forward'
  parent?: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text: string
  html?: string
  files: FilePart[]
}
export type Action =
  | { type: 'undo'; folder: 'trash' | 'archive' }
  | { type: 'read' | 'star'; value: boolean }
  | { type: 'archive' | 'trash' | 'restore' }
  | { type: 'tag'; id: string; value: boolean }
  | { type: 'move'; id: string }
export type Query = {
  accountId?: string
  folder?: Folder | 'starred' | 'all'
  tag?: string
  q?: string
  from?: string
  to?: string
  subject?: string
  unread?: boolean
  files?: boolean
  after?: number
  before?: number
  cursor?: string
  limit?: number
}
export type Page = {
  items: Message[]
  next?: string
  total: number
  unavailable: string[]
  partial: string[]
}
export type Submission = {
  at?: number
  subject?: string
  id: string
  draftId: string
  revision: string
  state: 'checking' | 'submitted' | 'sent' | 'rejected'
  messageId?: string
}
export type Overview = {
  pending?: Array<Submission & { accountId: string }>
  accounts: Account[]
  providers: Provider[]
  demo: boolean
  counts: Record<string, number>
}
export class MailError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}
export function createMail(options: { baseUrl?: string; fetch?: typeof fetch } = {}) {
  async function call<T>(path: string, body?: unknown): Promise<T> {
    const res = await (options.fetch ?? globalThis.fetch)((options.baseUrl ?? '') + '/api/' + path, {
      credentials: 'same-origin',
      headers: { 'X-Mail-Client': '1', 'Content-Type': 'application/json' },
      method: body === undefined ? 'GET' : 'POST',
      body: JSON.stringify(body),
    })
    const data = await res.json()
    if (!res.ok) throw new MailError(data.code, data.message, res.status)
    return data
  }
  return {
    overview: () => call<Overview>('overview'),
    connect: (provider: Provider, accountId?: string) =>
      call<{ url: string }>('connect', { provider, accountId }),
    searchProvider: (term: string, accountId?: string) => call<Page>('find', { term, accountId }),
    search: (query: Query = {}) => call<Page>('search', query),
    account: (id: string) => {
      const act = <T>(op: string, params: unknown = {}) => call<T>(encodeURIComponent(id) + '/' + op, params)
      return {
        settings: (name: string, signature: string) => act<Account>('settings', { name, signature }),
        disconnect: () => act<{ ok: true }>('disconnect'),
        sync: () => act<Account>('sync'),
        open: (messageId: string) => act<Detail>('open', { messageId }),
        thread: (thread: string) => act<Message[]>('thread', { thread }),
        update: (ids: string[], action: Action) =>
          act<{ id: string; error?: string }[]>('update', { ids, action }),
        drafts: {
          save: (draft: Draft) => act<Detail>('draft', draft),
          discard: (draftId: string, revision: string) => act<{ ok: true }>('discard', { draftId, revision }),
        },
        send: (draftId: string, revision: string, key: string) =>
          act<Submission>('send', { draftId, revision, key }),
        status: (key: string) => act<Submission>('status', { key }),
      }
    },
  }
}
