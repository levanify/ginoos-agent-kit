import { useEffect, useState, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Inbox,
  Star,
  Send,
  FilePenLine,
  Archive,
  Trash2,
  Mail,
  MailOpen,
  Plus,
  Search,
  Settings,
  PenSquare,
  Paperclip,
  SlidersHorizontal,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Menu,
  ArrowLeft,
  Reply,
  ReplyAll,
  Forward,
  Download,
  FileText,
  Keyboard,
  X,
  Check,
  ShieldAlert,
  Tag,
  Folder,
  Undo2,
  Cloud,
  PanelsTopLeft,
  ChevronDown,
  ArrowUpRight,
  Layers,
  MailCheck,
} from 'lucide-react'
import type { Account, Overview, Message, Detail, Action, Query, Page, Provider } from '../src/sdk.ts'
import { Avatar, Modal, addresses, mail, size, stamp, download } from './common.tsx'
import { Compose, type ComposeState } from './compose.tsx'
import './style.css'

const folders = [
  ['inbox', 'Inbox', Inbox],
  ['starred', 'Starred', Star],
  ['sent', 'Sent', Send],
  ['drafts', 'Drafts', FilePenLine],
  ['archive', 'Archive', Archive],
  ['all', 'All mail', Layers],
  ['junk', 'Junk', ShieldAlert],
  ['trash', 'Trash', Trash2],
] as const
const providerNames = { gmail: 'Gmail', outlook: 'Outlook' }
const key = (m: Message) => m.accountId + ':' + m.id
function Icon({
  title,
  click,
  children,
  disabled = false,
}: {
  title: string
  click: () => void
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="icon"
      aria-label={title}
      title={title}
      disabled={disabled}
      onClick={click}
    >
      {children}
    </button>
  )
}
function ProviderIcon({ provider: p }: { provider: Provider }) {
  return p === 'outlook' ? (
    <span className="provider blue">
      <Cloud size={14} fill="currentColor" />
    </span>
  ) : (
    <span className="provider">
      <Mail size={15} />
    </span>
  )
}
function Body({ m }: { m: Detail }) {
  const [text, setText] = useState(false)
  const html = m.html.replace(/<img\b[^>]*>/gi, (tag) => {
    const cid = tag.match(/src="cid:([a-z0-9._@+-]+)"/i)?.[1]
    const f = cid && m.files.find((f) => f.cid === cid)
    return f && /^image\/(png|gif|jpeg|webp)$/i.test(f.type) && /^[a-z0-9+/]+=*$/i.test(f.data)
      ? tag.replace('cid:' + cid, 'data:' + f.type + ';base64,' + f.data)
      : ''
  })
  return (
    <>
      {m.html && (
        <button className="texttoggle" onClick={() => setText(!text)}>
          {text ? 'Show formatted' : 'Plain text'}
        </button>
      )}
      {m.html && !text ? (
        <div className="letter" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <div className="letter plaintext" dir="auto">
          {m.text}
        </div>
      )}
      {!!m.files.length && (
        <div className="attachments">
          {m.files.map((f, i) => (
            <button key={i} onClick={() => download(f)}>
              <FileText />
              <span>
                {f.name}
                <small>{size(f.size)}</small>
              </span>
              <Download />
            </button>
          ))}
        </div>
      )}
    </>
  )
}
function Manage({ info, close, refresh }: { info: Overview; close: () => void; refresh: () => void }) {
  const [error, setError] = useState('')
  async function connect(p: Provider, id?: string) {
    try {
      location.assign((await mail.connect(p, id)).url)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Modal title="Accounts" close={close}>
      <div className="modalhead">
        <h2>Mail accounts</h2>
        <Icon title="Close" click={close}>
          <X />
        </Icon>
      </div>
      <section className="manage">
        {info.demo && (
          <p>
            This demo uses sample mail. Sending stays in this browser session. Start the server with
            credentials to connect live accounts.
          </p>
        )}
        {info.accounts.map((a) => (
          <details key={a.id}>
            <summary>
              <ProviderIcon provider={a.provider} />
              {a.email}
              <ChevronDown />
            </summary>
            <p>
              {a.error || (a.synced ? 'Last sync ' + new Date(a.synced).toLocaleString() : 'Sync pending')}
            </p>
            {a.pushError && <p>Notifications unavailable. Polling for mail.</p>}
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                try {
                  await mail.account(a.id).settings(String(data.get('name')), String(data.get('signature')))
                  refresh()
                  close()
                } catch (e) {
                  setError((e as Error).message)
                }
              }}
            >
              <label>
                Account name
                <input name="name" defaultValue={a.name} required />
              </label>
              <label>
                Signature
                <textarea name="signature" defaultValue={a.signature} />
              </label>
              <button className="primary">Save changes</button>
            </form>
            {!info.demo && <button onClick={() => connect(a.provider, a.id)}>Reconnect</button>}
            <button
              className="danger"
              onClick={async () => {
                if (
                  confirm(
                    'Disconnect ' +
                      a.email +
                      ' and remove its local mail? Revoke app access in your provider settings as well.',
                  )
                ) {
                  try {
                    await mail.account(a.id).disconnect()
                    refresh()
                    close()
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }
              }}
            >
              Disconnect
            </button>
          </details>
        ))}
        {!info.demo &&
          (['gmail', 'outlook'] as const).map((p) => (
            <button
              className="connect"
              key={p}
              disabled={!info.providers.includes(p)}
              onClick={() => connect(p)}
            >
              <ProviderIcon provider={p} />
              Connect {providerNames[p]} {!info.providers.includes(p) && '· setup required'}
              <ArrowUpRight />
            </button>
          ))}
        {error && <p role="alert">{error}</p>}
        {!info.demo && (
          <form method="post" action="/access/signout">
            <button>Sign out</button>
          </form>
        )}
      </section>
    </Modal>
  )
}
function App() {
  const [info, setInfo] = useState<Overview>({ accounts: [], counts: {}, providers: [], demo: false })
  const [remote, setRemote] = useState(false)
  const [page, setPage] = useState<Page>(),
    [q, setQ] = useState<Query>({ folder: 'inbox' }),
    [term, setTerm] = useState('')
  const [selected, setSelected] = useState(''),
    [checked, setChecked] = useState<string[]>([])
  const [detail, setDetail] = useState<Detail>(),
    [thread, setThread] = useState<Message[]>([])
  const [mobile, setMobile] = useState(false),
    [nav, setNav] = useState(false),
    [busy, setBusy] = useState(false)
  const [modal, setModal] = useState(''),
    [composer, setComposer] = useState<ComposeState>()
  const [undo, setUndo] = useState<{ label: string; items: Message[]; folder: 'trash' | 'archive' }>()
  const [notice, setNotice] = useState(''),
    [problem, setProblem] = useState(''),
    [reload, setReload] = useState(0)
  const [back, setBack] = useState<Query[]>([])
  const search = useRef<HTMLInputElement>(null)
  const accounts = info.accounts,
    rows = page?.items ?? [],
    index = rows.findIndex((m) => key(m) === selected),
    current = rows[index]
  const account = (m: Message) => accounts.find((a) => a.id === m.accountId)!
  const active = accounts.find((a) => a.id === q.accountId)
  const collections = accounts.flatMap((a) => a.collections.map((c) => ({ ...c, a })))
  const title = q.tag
    ? collections.find((c) => c.id === q.tag && c.a.id === q.accountId)?.name
    : q.q
      ? 'Search results'
      : (folders.find(([k]) => k === q.folder)?.[1] ?? 'Search results')
  const refresh = () => setReload((n) => n + 1)
  const fail = (e: unknown) => setProblem((e as Error).message || 'Something went wrong.')
  function navigate(query: Query) {
    setRemote(false)
    setQ(query)
    setTerm(query.q ?? '')
    setNav(false)
    setMobile(false)
    setSelected('')
    setChecked([])
    setPage(undefined)
    setBack([])
    setProblem('')
  }
  function pick(m: Message) {
    document
      .querySelectorAll('.row')
      [rows.findIndex((r) => key(m) === key(r))]?.scrollIntoView({ block: 'nearest' })
    setSelected(key(m))
    setMobile(true)
    setProblem('')
  }
  useEffect(() => {
    if (location.search) {
      setNotice(
        location.search.includes('failed')
          ? 'Could not connect. Check consent and try again.'
          : 'Connected. Fetching your mail…',
      )
      history.replaceState(null, '', '/')
    }
    const i = setInterval(() => {
      if (!document.hidden && !remote) refresh()
    }, 30000)
    return () => clearInterval(i)
  }, [remote])
  useEffect(() => {
    if (notice) {
      const i = setTimeout(() => setNotice(''), 6000)
      return () => clearTimeout(i)
    }
  }, [notice])
  useEffect(() => {
    let live = true
    Promise.all([mail.overview(), remote && q.q ? mail.searchProvider(q.q, q.accountId) : mail.search(q)])
      .then(([info, page]) => {
        if (!live) return
        setInfo(info)
        setPage(page)
        setSelected((prev) =>
          page.items.some((m) => key(m) === prev) ? prev : page.items.length ? key(page.items[0]) : '',
        )
        setChecked((prev) => prev.filter((k) => page.items.some((m) => key(m) === k)))
      })
      .catch((e) => {
        if (live) fail(e)
      })
    return () => {
      live = false
    }
  }, [q, reload, remote])
  useEffect(() => {
    setDetail(undefined)
    setThread([])
    if (!current) return
    let live = true
    const api = mail.account(current.accountId)
    api
      .open(current.id)
      .then((m) => {
        if (live) setDetail(m)
      })
      .catch((e) => {
        if (live) fail(e)
      })
    api
      .thread(current.thread)
      .then((t) => {
        if (live) setThread(t)
      })
      .catch((e) => {
        if (live) fail(e)
      })
    return () => {
      live = false
    }
  }, [current?.accountId, current?.id, current?.revision])
  const targets = checked.length ? rows.filter((m) => checked.includes(key(m))) : current ? [current] : []
  async function sync() {
    setBusy(true)
    setProblem('')
    const result = await Promise.allSettled(
      (active ? [active] : accounts).map((a) => mail.account(a.id).sync()),
    )
    setBusy(false)
    refresh()
    if (result.some((r) => r.status === 'rejected'))
      setProblem('Some accounts could not sync. Check account settings.')
    else setNotice('Mail refreshed')
  }
  async function change(action: Action, items = targets) {
    if (!items.length) return
    try {
      const result = await Promise.all(
        [...new Set(items.map((m) => m.accountId))].map((id) =>
          mail.account(id).update(
            items.filter((m) => m.accountId === id).map((m) => m.id),
            action,
          ),
        ),
      )
      const errors = result.flat().filter((r) => r.error)
      setChecked(items.filter((m) => errors.some((e) => e.id === m.id)).map(key))
      setModal('')
      refresh()
      if (errors.length) setProblem(errors.length + ' failed. ' + errors[0].error)
      else {
        setProblem('')
        if (
          (action.type === 'archive' || action.type === 'trash') &&
          items.every((m) => m.folder === 'inbox')
        ) {
          const label =
            (action.type === 'archive' ? 'Archived ' : 'Moved to trash · ') +
            items.length +
            (items.length > 1 ? ' messages' : ' message')
          setUndo({ label, items, folder: action.type })
          setNotice(label)
        } else if (items.length > 1) setNotice('Updated ' + items.length + ' messages')
      }
    } catch (e) {
      fail(e)
    }
  }
  async function toggleRead() {
    if (current) await change({ type: 'read', value: current.unread })
  }
  async function compose(kind: ComposeState['kind'] = 'new') {
    if (kind === 'new') {
      if (!accounts.length) {
        setModal('accounts')
        return
      }
      setComposer({ kind, account: active ?? accounts[0] })
      return
    }
    if (!detail || !current || detail.accountId !== current.accountId) return
    setComposer({ kind, account: account(detail), original: detail })
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        modal ||
        composer ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName)
      )
        return
      const cmd: Record<string, () => void> = {
        '/': () => search.current?.focus(),
        '?': () => setModal('keys'),
        c: () => compose(),
        j: () => rows[index + 1] && pick(rows[index + 1]),
        k: () => rows[index - 1] && pick(rows[index - 1]),
        e: () => change({ type: 'archive' }),
        r: () => compose('reply'),
        a: () => compose('replyAll'),
        f: () => compose('forward'),
        Escape: () => {
          setNav(false)
          setMobile(false)
          setChecked([])
        },
      }
      if (cmd[e.key]) {
        e.preventDefault()
        cmd[e.key]()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const openDetail = async (m: Message) => {
    try {
      const d = await mail.account(m.accountId).open(m.id)
      if (selectedRef.current === selected) setDetail(d)
    } catch (e) {
      fail(e)
    }
  }
  const folder = q.folder
  function step(next: number) {
    if (rows[index + next]) pick(rows[index + next])
  }
  return (
    <div className={'layout ' + (mobile ? 'reading ' : '') + (nav ? 'navopen' : '')}>
      {nav && <button className="shade" onClick={() => setNav(false)} aria-label="Hide navigation" />}
      <aside>
        <div className="brand">
          <span>
            <MailCheck />
          </span>
          Agent Mail
        </div>
        <button className="primary compose" onClick={() => compose()}>
          <PenSquare />
          Compose <kbd>C</kbd>
        </button>
        <nav aria-label="Mailboxes">
          {folders.map(([k, name, Icon]) => (
            <button
              key={k}
              className={!q.tag && folder === k ? 'active' : ''}
              onClick={() => navigate({ folder: k, accountId: q.accountId })}
            >
              <Icon />
              {name}
              {!q.accountId && !!info.counts[k] && <strong>{info.counts[k]}</strong>}
            </button>
          ))}
          <h4>
            Accounts
            <Icon title="Add account" click={() => setModal('accounts')}>
              <Plus />
            </Icon>
          </h4>
          <button className={!q.accountId ? 'chosen' : ''} onClick={() => navigate({ folder: 'inbox' })}>
            <PanelsTopLeft />
            All accounts
          </button>
          {accounts.map((a) => (
            <button
              key={a.id}
              title={a.email}
              className={a.id === q.accountId ? 'chosen' : ''}
              onClick={() => navigate({ accountId: a.id, folder: 'inbox' })}
            >
              <ProviderIcon provider={a.provider} />
              <span className="cut">{a.name}</span>
              {a.error && '!'}
            </button>
          ))}
          {collections.length > 0 && <h4>Labels & folders</h4>}
          {collections.map(({ name, id, kind, a }, i) => (
            <button
              key={a.id + id}
              title={a.name}
              className={q.tag === id && q.accountId === a.id ? 'active' : ''}
              onClick={() => navigate({ tag: id, accountId: a.id })}
            >
              {kind === 'folder' ? <Folder /> : <i className={'dot color' + (i % 5)} />}
              <span className="cut">{name}</span>
            </button>
          ))}
        </nav>
        <div className="profile">
          <Avatar name={info.demo ? 'Alex Morgan' : accounts[0]?.name || 'Me'} />
          <span className="cut">
            {info.demo ? 'Alex Morgan' : 'Accounts'}
            <small>{info.demo ? 'Demo mailbox' : accounts.length + ' connected'}</small>
          </span>
          <Icon title="Account settings" click={() => setModal('accounts')}>
            <Settings />
          </Icon>
        </div>
      </aside>
      <main>
        <header>
          <button className="hamburger" onClick={() => setNav(true)} aria-label="Navigation">
            <Menu />
          </button>
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault()
              navigate({ q: term, accountId: q.accountId, folder: term ? 'all' : 'inbox' })
            }}
          >
            <Search />
            <input
              aria-label="Search mail"
              ref={search}
              placeholder="Search mail"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            {term ? (
              <Icon title="Clear search" click={() => navigate({ folder: 'inbox' })}>
                <X />
              </Icon>
            ) : (
              <kbd>/</kbd>
            )}
            <button
              type="button"
              className="icon"
              title="Search filters"
              aria-label="Search filters"
              onClick={() => setModal('filters')}
            >
              <SlidersHorizontal />
            </button>
          </form>
          <div className="topright">
            {info.demo && (
              <span className="demo">
                <i />
                Demo
              </span>
            )}
            <Icon title="Keyboard shortcuts" click={() => setModal('keys')}>
              <Keyboard />
            </Icon>
            <Icon title="Refresh mail" disabled={busy} click={sync}>
              <RefreshCw className={busy ? 'spin' : ''} />
            </Icon>
          </div>
        </header>
        {problem && (
          <div className="problem" role="alert">
            {problem}
            <Icon title="Dismiss error" click={() => setProblem('')}>
              <X />
            </Icon>
          </div>
        )}
        <div className="panes">
          <section className="list">
            <div className="listtitle">
              <h1>{title}</h1>
              <span>{page?.total ?? ''}</span>
              <button
                className={'filter ' + (q.unread ? 'on' : '')}
                onClick={() => navigate({ ...q, cursor: undefined, unread: !q.unread })}
              >
                Unread {q.unread ? <Check /> : <span className="circle" />}
              </button>
            </div>
            {q.q && !remote && (
              <button
                className="searchmore"
                onClick={() => {
                  setPage(undefined)
                  setRemote(true)
                  setChecked([])
                }}
              >
                <Search />
                Search message bodies with provider
              </button>
            )}
            {remote && (
              <button className="searchmore" onClick={() => setRemote(false)}>
                Back to cached results
              </button>
            )}
            {!!(page?.partial.length || page?.unavailable.length) && (
              <button className="warning" onClick={() => setModal('accounts')}>
                {page.unavailable.length
                  ? 'Account unavailable · check settings'
                  : remote
                    ? 'Limited to 35 matches per account'
                    : 'Syncing older messages…'}
              </button>
            )}
            {!!checked.length && (
              <div className="bulk">
                <button onClick={() => setChecked(checked.length === rows.length ? [] : rows.map(key))}>
                  {checked.length === rows.length ? 'Clear' : 'All'}
                </button>
                {checked.length} selected
                <Icon title="Mark selected read" click={() => change({ type: 'read', value: true })}>
                  <MailOpen />
                </Icon>
                <Icon title="Archive selected" click={() => change({ type: 'archive' })}>
                  <Archive />
                </Icon>
                <Icon title="Trash selected" click={() => change({ type: 'trash' })}>
                  <Trash2 />
                </Icon>
              </div>
            )}
            <div className="scrolllist">
              {q.folder === 'sent' &&
                info.pending
                  ?.filter((s) => !q.accountId || s.accountId === q.accountId)
                  .map((s) => (
                    <button
                      key={s.id}
                      className="warning pending"
                      onClick={async () => {
                        try {
                          const result = await mail.account(s.accountId).status(s.id)
                          setNotice(
                            result.state === 'sent'
                              ? 'Sent copy found'
                              : 'Still unconfirmed. Check the provider before sending again.',
                          )
                          refresh()
                        } catch (e) {
                          fail(e)
                        }
                      }}
                    >
                      <b>{s.subject || '(No subject)'}</b>
                      {s.state === 'checking' ? 'Send uncertain' : 'Submitted'} · Check again
                    </button>
                  ))}
              {rows.map((m, i) => {
                const author = ['drafts', 'sent'].includes(m.folder)
                  ? 'To: ' + (addresses(m.to) || 'No recipient')
                  : m.from.name || m.from.email
                return (
                  <article
                    key={key(m)}
                    className={
                      'row ' +
                      (i === index ? 'selected ' : '') +
                      (m.unread ? 'unread ' : '') +
                      (checked.includes(key(m)) ? 'checked' : '')
                    }
                  >
                    <input
                      aria-label={'Select ' + m.subject}
                      type="checkbox"
                      checked={checked.includes(key(m))}
                      onChange={(e) =>
                        setChecked(
                          e.target.checked ? [...checked, key(m)] : checked.filter((k) => k !== key(m)),
                        )
                      }
                    />
                    <button className="hit" onClick={() => pick(m)}>
                      <span className="rowtop">
                        <span className="cut">{author}</span>
                        <time>{stamp(m.date)}</time>
                      </span>
                      <span className="subject cut">{m.subject || '(No subject)'}</span>
                      <span className="snippet cut">{m.preview}</span>
                    </button>
                    <div className="rowicons">
                      {m.hasFiles && <Paperclip />}
                      <Icon
                        title={m.starred ? 'Unstar' : 'Star'}
                        click={() => change({ type: 'star', value: !m.starred }, [m])}
                      >
                        <Star className={m.starred ? 'gold' : ''} />
                      </Icon>
                    </div>
                  </article>
                )
              })}
              {!rows.length && (
                <div className="empty">
                  <Inbox />
                  {!page
                    ? 'Loading mail…'
                    : !accounts.length
                      ? 'Connect an account to begin'
                      : 'No messages here'}
                  {page && !accounts.length && (
                    <button onClick={() => setModal('accounts')}>Connect account</button>
                  )}
                </div>
              )}
            </div>
            {(back.length > 0 || page?.next) && (
              <div className="pagination">
                <Icon
                  disabled={!back.length}
                  title="Previous page"
                  click={() => {
                    setQ(back.at(-1)!)
                    setBack(back.slice(0, -1))
                  }}
                >
                  <ChevronLeft />
                </Icon>
                Page {back.length + 1}
                <Icon
                  disabled={!page?.next}
                  title="Next page"
                  click={() => {
                    setBack([...back, q])
                    setQ({ ...q, cursor: page?.next })
                  }}
                >
                  <ChevronRight />
                </Icon>
              </div>
            )}
          </section>
          <section className="reader">
            <div className="toolbar">
              <button className="back" aria-label="Back to list" onClick={() => setMobile(false)}>
                <ArrowLeft />
              </button>
              {current && (
                <>
                  {current.folder !== 'drafts' && (
                    <>
                      {['archive', 'trash', 'junk', 'other'].includes(current.folder) ? (
                        <Icon title="Move to inbox" click={() => change({ type: 'restore' })}>
                          <Undo2 />
                        </Icon>
                      ) : (
                        <Icon title="Archive" click={() => change({ type: 'archive' })}>
                          <Archive />
                        </Icon>
                      )}
                      <Icon title={current.unread ? 'Mark read' : 'Mark unread'} click={toggleRead}>
                        {current.unread ? <MailOpen /> : <Mail />}
                      </Icon>
                      {current.folder !== 'trash' && (
                        <Icon title="Move to trash" click={() => change({ type: 'trash' })}>
                          <Trash2 />
                        </Icon>
                      )}
                      <div className="divider" />
                      <Icon title="Organize" click={() => setModal('organize')}>
                        <Tag />
                      </Icon>
                      <Icon
                        title={current.starred ? 'Unstar message' : 'Star message'}
                        click={() => change({ type: 'star', value: !current.starred })}
                      >
                        <Star className={current.starred ? 'gold' : ''} />
                      </Icon>
                    </>
                  )}
                  <span className="spacer" />
                  <span>
                    {index + 1} of {rows.length}
                  </span>
                  <Icon title="Previous message" click={() => step(-1)} disabled={index < 1}>
                    <ChevronLeft />
                  </Icon>
                  <Icon title="Next message" click={() => step(1)} disabled={index === rows.length - 1}>
                    <ChevronRight />
                  </Icon>
                </>
              )}
            </div>
            {detail &&
            current &&
            detail.accountId === current.accountId &&
            detail.thread === current.thread ? (
              <div key={key(detail)} className="paper">
                <div className="context">
                  <ProviderIcon provider={account(current).provider} />
                  {account(current).email}
                  {account(current)
                    .collections.filter((c) =>
                      (detail.id === current.id ? current : detail).tags.includes(c.id),
                    )
                    .map((c) => (
                      <span className="chip" key={c.id}>
                        {c.name}
                      </span>
                    ))}
                </div>
                <h2>{detail.subject || '(No subject)'}</h2>
                {thread
                  .filter((m) => m.id !== detail.id)
                  .map((m) => (
                    <button className="collapsed" key={m.id} onClick={() => openDetail(m)}>
                      <Avatar name={m.from.name || m.from.email} />
                      <b>{m.from.name || m.from.email}</b>
                      <span className="cut">{m.preview}</span>
                      <time>{stamp(m.date)}</time>
                    </button>
                  ))}
                <div className="sender">
                  <Avatar name={detail.from.name || detail.from.email} />
                  <div>
                    <b>{detail.from.name || detail.from.email}</b>
                    <details>
                      <summary>
                        To {addresses(detail.to) || 'undisclosed recipients'} <ChevronDown />
                      </summary>
                      <div>From {detail.from.email}</div>
                      {!!detail.cc.length && <div>Cc {addresses(detail.cc)}</div>}
                      {!!detail.bcc.length && <div>Bcc {addresses(detail.bcc)}</div>}
                      {!!detail.replyTo.length && <div>Reply to {addresses(detail.replyTo)}</div>}
                      <div>{new Date(detail.date).toLocaleString()}</div>
                    </details>
                  </div>
                  <time>{stamp(detail.date)}</time>
                </div>
                <Body m={detail} />
                <div className="actions">
                  {detail.draftId ? (
                    <button
                      className="primary"
                      onClick={() => setComposer({ kind: 'new', original: detail, account: account(detail) })}
                    >
                      <PenSquare />
                      Edit draft
                    </button>
                  ) : (
                    <>
                      <button onClick={() => compose('reply')}>
                        <Reply />
                        Reply
                      </button>
                      <button onClick={() => compose('replyAll')}>
                        <ReplyAll />
                        Reply all
                      </button>
                      <button onClick={() => compose('forward')}>
                        <Forward />
                        Forward
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="empty">
                <MailOpen />
                {current ? 'Opening message…' : 'Select a message to read'}
              </div>
            )}
          </section>
        </div>
      </main>
      {composer && (
        <Compose
          start={composer}
          accounts={accounts}
          finish={(message) => {
            setComposer(undefined)
            if (message) setNotice(message)
            refresh()
          }}
        />
      )}
      {modal === 'accounts' && (
        <Manage
          info={info}
          close={() => setModal('')}
          refresh={() => {
            navigate({ folder: 'inbox' })
            refresh()
          }}
        />
      )}
      {modal && modal !== 'accounts' && (
        <Modal title={modal} close={() => setModal('')}>
          <div className="modalhead">
            <h2>
              {modal === 'keys'
                ? 'Keyboard shortcuts'
                : modal === 'filters'
                  ? 'Search mail'
                  : 'Organize mail'}
            </h2>
            <Icon title="Close" click={() => setModal('')}>
              <X />
            </Icon>
          </div>
          <section className="manage">
            {modal === 'keys' &&
              Object.entries({
                'J / K': 'Next / previous',
                C: 'Compose',
                R: 'Reply',
                A: 'Reply all',
                F: 'Forward',
                E: 'Archive',
                '/': 'Search',
                '?': 'Shortcuts',
                Esc: 'Back',
              }).map(([k, v]) => (
                <button
                  className="shortcut"
                  key={k}
                  onClick={() => {
                    setModal('')
                    if (k === 'J / K') step(1)
                    if (k === 'C') void compose()
                    if (k === 'R') void compose('reply')
                    if (k === 'A') void compose('replyAll')
                    if (k === 'F') void compose('forward')
                    if (k === 'E') void change({ type: 'archive' })
                    if (k === '/') setTimeout(() => search.current?.focus(), 0)
                    if (k === 'Esc') setMobile(false)
                  }}
                >
                  {v}
                  <kbd>{k}</kbd>
                </button>
              ))}
            {modal === 'filters' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const f = new FormData(e.currentTarget),
                    val = (k: string) => String(f.get(k) || '') || undefined
                  navigate({
                    accountId: q.accountId,
                    folder: 'all',
                    q: term,
                    subject: val('subject'),
                    from: val('from'),
                    to: val('to'),
                    after: val('after') ? new Date(val('after') + 'T00:00').valueOf() : undefined,
                    before: val('before') ? new Date(val('before') + 'T00:00').valueOf() : undefined,
                    files: !!val('files'),
                    unread: !!val('unread'),
                  })
                  setModal('')
                }}
              >
                <p>Search synced senders, recipients, subjects and previews.</p>
                {(['from', 'to', 'subject', 'after', 'before'] as const).map((k) => (
                  <label key={k}>
                    {k}
                    <input
                      name={k}
                      type={['after', 'before'].includes(k) ? 'date' : 'text'}
                      defaultValue={typeof q[k] === 'string' ? q[k] : undefined}
                    />
                  </label>
                ))}
                <label>
                  <input type="checkbox" name="files" defaultChecked={q.files} />
                  Has attachments
                </label>
                <label>
                  <input type="checkbox" name="unread" defaultChecked={q.unread} />
                  Unread only
                </label>
                <button className="primary">Search</button>
              </form>
            )}
            {modal === 'organize' && current && (
              <>
                {account(current).collections.map((c) => (
                  <button
                    className="connect"
                    key={c.id}
                    onClick={() =>
                      change(
                        c.kind === 'folder'
                          ? { type: 'move', id: c.id }
                          : { type: 'tag', id: c.id, value: !current.tags.includes(c.id) },
                        [current],
                      )
                    }
                  >
                    {c.kind === 'folder' ? <Folder /> : <Tag />}
                    {c.name}
                    {current.tags.includes(c.id) && <Check />}
                  </button>
                ))}
                {!account(current).collections.length && <p>No custom labels or folders in this account.</p>}
              </>
            )}
          </section>
        </Modal>
      )}
      {notice && (
        <div role="status" className="snack">
          {notice}
          {undo && notice === undo.label && (
            <button
              className="undo"
              onClick={() => {
                setNotice('')
                void change({ type: 'undo', folder: undo.folder }, undo.items)
                setUndo(undefined)
              }}
            >
              Undo
            </button>
          )}
          <Icon title="Dismiss" click={() => setNotice('')}>
            <X />
          </Icon>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
