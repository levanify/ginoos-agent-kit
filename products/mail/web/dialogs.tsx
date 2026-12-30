import type { ReactNode } from 'react'
import { Check, Folder, Tag, X } from 'lucide-react'
import type { Account, Action, Message, Query } from '../src/sdk.ts'
import { Icon, Modal } from './common.tsx'
function Dialog({
  name,
  title,
  close,
  children,
}: {
  name: string
  title: string
  close: () => void
  children: ReactNode
}) {
  return (
    <Modal title={name} close={close}>
      <div className="modalhead">
        <h2>{title}</h2>
        <Icon title="Close" click={close}>
          <X />
        </Icon>
      </div>
      <section className="manage">{children}</section>
    </Modal>
  )
}
/** What can be done from the keyboard. App maps each key to what it does, here and in the page. */
const shortcuts = [
  ['J / K', 'j', 'Next / previous'],
  ['C', 'c', 'Compose'],
  ['R', 'r', 'Reply'],
  ['A', 'a', 'Reply all'],
  ['F', 'f', 'Forward'],
  ['E', 'e', 'Archive'],
  ['/', '/', 'Search'],
  ['?', '?', 'Shortcuts'],
  ['Esc', 'Escape', 'Back'],
] as const
export function Shortcuts({ press, close }: { press: (key: string) => void; close: () => void }) {
  return (
    <Dialog name="keys" title="Keyboard shortcuts" close={close}>
      {shortcuts.map(([shown, key, does]) => (
        <button
          type="button"
          className="shortcut"
          key={key}
          onClick={() => {
            close()
            // The dialog gives the focus back when it is gone. Only then can the search field take it.
            if (key !== '?') setTimeout(() => press(key), 0)
          }}
        >
          {does}
          <kbd>{shown}</kbd>
        </button>
      ))}
    </Dialog>
  )
}
export function Filters({
  q,
  term,
  navigate,
  close,
}: {
  q: Query
  term: string
  navigate: (query: Query) => void
  close: () => void
}) {
  return (
    <Dialog name="filters" title="Search mail" close={close}>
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
          close()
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
        <button type="submit" className="primary">
          Search
        </button>
      </form>
    </Dialog>
  )
}
export function Organize({
  message,
  account,
  change,
  close,
}: {
  message: Message
  account: Account
  change: (action: Action, items: Message[]) => void
  close: () => void
}) {
  return (
    <Dialog name="organize" title="Organize mail" close={close}>
      {account.collections.map((c) => (
        <button
          type="button"
          className="connect"
          key={c.id}
          onClick={() =>
            change(
              c.kind === 'folder'
                ? { type: 'move', id: c.id }
                : { type: 'tag', id: c.id, value: !message.tags.includes(c.id) },
              [message],
            )
          }
        >
          {c.kind === 'folder' ? <Folder /> : <Tag />}
          {c.name}
          {message.tags.includes(c.id) && <Check />}
        </button>
      ))}
      {!account.collections.length && <p>No custom labels or folders in this account.</p>}
    </Dialog>
  )
}
