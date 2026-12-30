import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Inbox,
  MailOpen,
  Paperclip,
  Search,
  Star,
  Trash2,
} from 'lucide-react'
import type { Action, Message, Overview, Page, Query } from '../src/sdk.ts'
import { Icon, addresses, key, missingText, stamp } from './common.tsx'
export function List({
  title,
  info,
  q,
  page,
  remote,
  selected,
  checked,
  before,
  setChecked,
  navigate,
  searchBodies,
  checkAgain,
  change,
  pick,
  manage,
  previous,
  next,
}: {
  title: string
  info: Overview
  q: Query
  /** Undefined while it loads. */
  page: Page | undefined
  /** Whether the providers searched the bodies, instead of the server its summaries. */
  remote: boolean
  selected: string
  checked: string[]
  /** How many pages come before this one. */
  before: number
  setChecked: (keys: string[]) => void
  navigate: (query: Query) => void
  searchBodies: (remote: boolean) => void
  checkAgain: (accountId: string, submission: string) => void
  change: (action: Action, items?: Message[]) => void
  pick: (m: Message) => void
  manage: () => void
  previous: () => void
  next: () => void
}) {
  const { accounts } = info,
    rows = page?.items ?? [],
    missing = accounts
      .filter((a) => !q.accountId || a.id === q.accountId)
      .reduce((sum, a) => sum + (a.missing ?? 0), 0)
  return (
    <section className="list">
      <div className="listtitle">
        <h1>{title}</h1>
        <span>{page?.total ?? ''}</span>
        <button
          type="button"
          className={'filter ' + (q.unread ? 'on' : '')}
          onClick={() => navigate({ ...q, cursor: undefined, unread: !q.unread })}
        >
          Unread {q.unread ? <Check /> : <span className="circle" />}
        </button>
      </div>
      {q.q && !remote && (
        <button type="button" className="searchmore" onClick={() => searchBodies(true)}>
          <Search />
          Search message bodies with provider
        </button>
      )}
      {remote && (
        <button type="button" className="searchmore" onClick={() => searchBodies(false)}>
          Back to cached results
        </button>
      )}
      {!!(page?.partial.length || page?.unavailable.length) && (
        <button type="button" className="warning" onClick={manage}>
          {page.unavailable.length
            ? 'Account unavailable · check settings'
            : remote
              ? 'Limited to 35 matches per account'
              : 'Syncing older messages…'}
        </button>
      )}
      {!!missing && (
        <button type="button" className="warning" onClick={manage}>
          {missingText(missing)}
        </button>
      )}
      {!!checked.length && (
        <div className="bulk">
          <button
            type="button"
            onClick={() => setChecked(checked.length === rows.length ? [] : rows.map(key))}
          >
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
                type="button"
                key={s.id}
                className="warning pending"
                onClick={() => checkAgain(s.accountId, s.id)}
              >
                <b>{s.subject || '(No subject)'}</b>
                {s.state === 'checking' ? 'Send uncertain' : 'Submitted'} · Check again
              </button>
            ))}
        {rows.map((m) => {
          const author = ['drafts', 'sent'].includes(m.folder)
            ? 'To: ' + (addresses(m.to) || 'No recipient')
            : m.from.name || m.from.email
          return (
            <article
              key={key(m)}
              className={
                'row ' +
                (key(m) === selected ? 'selected ' : '') +
                (m.unread ? 'unread ' : '') +
                (checked.includes(key(m)) ? 'checked' : '')
              }
            >
              <input
                aria-label={'Select ' + m.subject}
                type="checkbox"
                checked={checked.includes(key(m))}
                onChange={(e) =>
                  setChecked(e.target.checked ? [...checked, key(m)] : checked.filter((k) => k !== key(m)))
                }
              />
              <button type="button" className="hit" onClick={() => pick(m)}>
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
            {!page ? 'Loading mail…' : !accounts.length ? 'Connect an account to begin' : 'No messages here'}
            {page && !accounts.length && (
              <button type="button" onClick={manage}>
                Connect account
              </button>
            )}
          </div>
        )}
      </div>
      {(before > 0 || page?.next) && (
        <div className="pagination">
          <Icon disabled={!before} title="Previous page" click={previous}>
            <ChevronLeft />
          </Icon>
          Page {before + 1}
          <Icon disabled={!page?.next} title="Next page" click={next}>
            <ChevronRight />
          </Icon>
        </div>
      )}
    </section>
  )
}
