import { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Keyboard, Menu, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import type { Overview, Message, Detail, Action, Query, Page } from '../src/sdk.ts'
import { Icon, key, mail } from './common.tsx'
import { Accounts } from './accounts.tsx'
import type { ComposeState } from './beginning.ts'
import { Compose } from './compose.tsx'
import { Filters, Organize, Shortcuts } from './dialogs.tsx'
import { List } from './list.tsx'
import { Reader } from './reader.tsx'
import { Sidebar, titleOf } from './sidebar.tsx'
import './style.css'

type Dialog = '' | 'accounts' | 'keys' | 'filters' | 'organize'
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
  const [modal, setModal] = useState<Dialog>(''),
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
  const account = accounts.find((a) => a.id === current?.accountId)
  const active = accounts.find((a) => a.id === q.accountId)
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
    const row = rows.findIndex((r) => key(m) === key(r))
    document.querySelectorAll('.row')[row]?.scrollIntoView({ block: 'nearest' })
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
    if (!notice) return
    const i = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(i)
  }, [notice])
  useEffect(() => {
    let live = true
    Promise.all([mail.overview(), remote && q.q ? mail.searchProvider(q.q, q.accountId) : mail.search(q)])
      .then(([info, page]) => {
        if (!live) return
        setInfo(info)
        setPage(page)
        setSelected((prev) =>
          page.items.some((m) => key(m) === prev) ? prev : page.items[0] ? key(page.items[0]) : '',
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
      if (errors[0]) setProblem(errors.length + ' failed. ' + errors[0].error)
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
  function compose(kind: ComposeState['kind'] = 'new', draft?: Detail) {
    const original = kind === 'new' ? draft : detail
    if (kind !== 'new' && original?.draftId) return
    if (kind === 'forward' && original?.omitted)
      setProblem('This message has an attachment that cannot be forwarded from here. Forward it in Outlook.')
    else if (original) {
      if (account && original.accountId === account.id) setComposer({ kind, account, original })
    } else if (kind === 'new') {
      const from = active ?? accounts[0]
      if (from) setComposer({ kind, account: from })
      else setModal('accounts')
    }
  }
  function step(by: number) {
    const next = rows[index + by]
    if (next) pick(next)
  }
  const keys: Record<string, () => void> = {
    '/': () => search.current?.focus(),
    '?': () => setModal('keys'),
    c: () => compose(),
    j: () => step(1),
    k: () => step(-1),
    e: () => void change({ type: 'archive' }),
    r: () => compose('reply'),
    a: () => compose('replyAll'),
    f: () => compose('forward'),
    Escape: () => {
      setNav(false)
      setMobile(false)
      setChecked([])
    },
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
      const press = keys[e.key]
      if (press) {
        e.preventDefault()
        press()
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
  async function checkAgain(accountId: string, submission: string) {
    try {
      const result = await mail.account(accountId).status(submission)
      setNotice(
        result.state === 'sent'
          ? 'Sent copy found'
          : 'Still unconfirmed. Check the provider before sending again.',
      )
      refresh()
    } catch (e) {
      fail(e)
    }
  }
  return (
    <div className={'layout ' + (mobile ? 'reading ' : '') + (nav ? 'navopen' : '')}>
      {nav && (
        <button type="button" className="shade" onClick={() => setNav(false)} aria-label="Hide navigation" />
      )}
      <Sidebar
        info={info}
        q={q}
        navigate={navigate}
        compose={() => compose()}
        manage={() => setModal('accounts')}
      />
      <main>
        <header>
          <button type="button" className="hamburger" onClick={() => setNav(true)} aria-label="Navigation">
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
          <List
            title={titleOf(q, info)}
            info={info}
            q={q}
            page={page}
            remote={remote}
            selected={selected}
            checked={checked}
            before={back.length}
            setChecked={setChecked}
            navigate={navigate}
            searchBodies={(bodies) => {
              if (bodies) {
                setPage(undefined)
                setChecked([])
              }
              setRemote(bodies)
            }}
            checkAgain={checkAgain}
            change={change}
            pick={pick}
            manage={() => setModal('accounts')}
            previous={() => {
              const last = back.at(-1)
              if (!last) return
              setQ(last)
              setBack(back.slice(0, -1))
            }}
            next={() => {
              setBack([...back, q])
              setQ({ ...q, cursor: page?.next })
            }}
          />
          <Reader
            current={current}
            account={account}
            detail={detail}
            thread={thread}
            index={index}
            count={rows.length}
            change={change}
            step={step}
            open={openDetail}
            compose={compose}
            organize={() => setModal('organize')}
            back={() => setMobile(false)}
          />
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
        <Accounts
          info={info}
          close={() => setModal('')}
          refresh={() => {
            navigate({ folder: 'inbox' })
            refresh()
          }}
        />
      )}
      {modal === 'keys' && <Shortcuts press={(k) => keys[k]?.()} close={() => setModal('')} />}
      {modal === 'filters' && <Filters q={q} term={term} navigate={navigate} close={() => setModal('')} />}
      {modal === 'organize' && current && account && (
        <Organize message={current} account={account} change={change} close={() => setModal('')} />
      )}
      {notice && (
        <div role="status" className="snack">
          {notice}
          {undo && notice === undo.label && (
            <button
              type="button"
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
const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
