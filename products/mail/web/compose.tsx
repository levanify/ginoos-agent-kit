import { useState, useEffect, useRef } from 'react'
import { Bold, Italic, List, Paperclip, Trash2, X, Send, ChevronDown } from 'lucide-react'
import { type Account, type Draft, type Detail, type Address, type FilePart, MailError } from '../src/sdk.ts'
import { addresses, mail, Modal, size } from './common.tsx'
/** The saved draft that the person saw in full before sending. Only this can be sent. */
type Reviewed = Detail & { draftId: string }
export type ComposeState = { account: Account; kind: Draft['kind']; original?: Detail }
export function recipients(a: Account, m: Detail, all: boolean) {
  const own = new Set(a.aliases.map((s) => s.toLowerCase()))
  const filter = (items: Address[]) =>
    items.filter((x) => {
      const email = x.email.toLowerCase()
      if (!x.email || own.has(email)) return false
      own.add(email)
      return true
    })
  const direct = m.replyTo.length ? m.replyTo : [m.from]
  const to = filter(direct)
  if (all || !to.length) to.push(...filter(m.to))
  return { to, cc: all ? filter(m.cc) : [] }
}
/** What the fields hold when the composer opens. */
function beginning({ account: a, kind, original: m }: ComposeState) {
  const signature = a.signature ? '\n\n' + a.signature : ''
  if (!m) return { from: a.email, to: [], cc: [], bcc: [], subject: '', files: [], html: '', text: signature }
  if (m.draftId) return { ...m, from: m.from.email }
  const common = { from: a.email, bcc: [], html: '' }
  if (kind !== 'forward')
    return {
      ...common,
      ...recipients(a, m, kind === 'replyAll'),
      subject: /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject,
      files: [],
      text: signature,
    }
  const header = [
    '---------- Forwarded message ----------',
    'From: ' + m.from.email,
    'Date: ' + new Date(m.date).toLocaleString(),
    'Subject: ' + m.subject,
    'To: ' + addresses(m.to),
  ].join('\n')
  return {
    ...common,
    to: [],
    cc: [],
    subject: 'Fwd: ' + m.subject,
    files: m.files,
    text: signature + '\n\n' + header + '\n\n' + m.text,
  }
}
const split = (v: string) =>
  v
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter(Boolean)
export function Compose({
  start,
  accounts,
  finish,
}: {
  start: ComposeState
  accounts: Account[]
  finish: (message?: string) => void
}) {
  const { original: m, kind } = start,
    editing = !!m?.draftId,
    reply = kind.startsWith('reply'),
    forward = kind === 'forward'
  const [first] = useState(() => beginning(start))
  const [a, setAccount] = useState(start.account)
  const [from, setFrom] = useState(first.from)
  const [to, setTo] = useState(addresses(first.to)),
    [cc, setCc] = useState(addresses(first.cc)),
    [bcc, setBcc] = useState(addresses(first.bcc))
  const [showCc, toggleCc] = useState(!!(cc || bcc))
  const [subject, setSubject] = useState(first.subject)
  const [files, setFiles] = useState<FilePart[]>(first.files)
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false)
  const [reviewed, setReviewed] = useState<Reviewed>()
  const [status, setStatus] = useState(editing ? 'Saved' : '')
  const [error, setError] = useState(''),
    [blocked, setBlocked] = useState(false)
  const editor = useRef<HTMLDivElement>(null),
    alive = useRef(true),
    dirty = useRef(false),
    version = useRef(0)
  const saved = useRef<Detail | undefined>(editing ? m : undefined)
  const queue = useRef(Promise.resolve()),
    timer = useRef<number>(0),
    halt = useRef(false),
    intent = useRef(crypto.randomUUID())
  useEffect(() => {
    const el = editor.current
    if (!el) return
    // biome-ignore lint/plugin: `safe` on the server has cleaned the draft, and it must be editable
    if (first.html) el.innerHTML = first.html
    else el.innerText = first.text
    if (reply || editing) el.focus()
    const before = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', before)
    return () => {
      alive.current = false
      clearTimeout(timer.current)
      window.removeEventListener('beforeunload', before)
    }
  }, [])
  function change() {
    dirty.current = true
    version.current++
    setStatus('Unsaved')
    setError('')
  }
  function read(): Draft {
    const old = saved.current
    return {
      kind,
      parent: !editing ? m?.id : undefined,
      draftId: old?.draftId,
      revision: old?.revision,
      from,
      to: split(to),
      cc: split(cc),
      bcc: split(bcc),
      subject,
      files,
      text: editor.current?.innerText ?? '',
      html: editor.current?.innerHTML,
    }
  }
  const latest = useRef(read)
  latest.current = read
  function save() {
    clearTimeout(timer.current)
    const task = queue.current.then(async () => {
      if (halt.current) throw new Error('Check the provider draft before continuing.')
      if (!dirty.current && saved.current) return
      const v = version.current
      setStatus('Saving…')
      try {
        const current = await mail.account(a.id).drafts.save(latest.current())
        saved.current = current
        if (!alive.current) return
        if (v === version.current) {
          dirty.current = false
          setStatus(a.demo ? 'Saved in demo' : 'Saved to ' + a.name)
          setFiles(current.files)
        } else setStatus('Unsaved')
      } catch (e) {
        setStatus('Unsaved')
        if (!(e instanceof MailError) || ['conflict', 'draft_unknown', 'missing'].includes(e.code)) {
          halt.current = true
          setBlocked(true)
        }
        throw e
      }
    })
    queue.current = task.catch(() => {})
    return task
  }
  useEffect(() => {
    if (!dirty.current || busy || loading || reviewed || blocked) return
    timer.current = window.setTimeout(() => save().catch((e) => setError(e.message)), 1500)
    return () => clearTimeout(timer.current)
  })
  async function run(fn: () => Promise<void>) {
    if (busy || loading) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function close() {
    if (reviewed) {
      setReviewed(undefined)
      return
    }
    void run(async () => {
      if (dirty.current) await save()
      finish(saved.current ? 'Draft saved' : undefined)
    })
  }
  function discard() {
    void run(async () => {
      if (!confirm('Discard this draft and its attachments?')) return
      clearTimeout(timer.current)
      await queue.current
      const d = saved.current
      if (d?.draftId && !blocked) await mail.account(a.id).drafts.discard(d.draftId, d.revision)
      finish(blocked ? 'Local edits discarded' : 'Draft discarded')
    })
  }
  async function attach(list: FileList) {
    const items = Array.from(list)
    if ([...files, ...items].reduce((n, f) => n + f.size, 0) > 25000000) {
      setError('Attachments exceed 25 MB.')
      return
    }
    setLoading(true)
    try {
      const next = await Promise.all(
        items.map(
          (f) =>
            new Promise<FilePart>((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () =>
                resolve({
                  name: f.name,
                  type: f.type || 'application/octet-stream',
                  size: f.size,
                  data: String(reader.result).split(',')[1] ?? '',
                })
              reader.onerror = () => reject(new Error('Unable to read ' + f.name))
              reader.readAsDataURL(f)
            }),
        ),
      )
      setFiles([...files, ...next])
      change()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  function prepare() {
    void run(async () => {
      if (!split(to + ',' + cc + ',' + bcc).length) throw Error('Add a recipient.')
      await save()
      const current = saved.current
      if (!current?.draftId) throw Error('Save the draft before reviewing it.')
      setReviewed({ ...current, draftId: current.draftId })
    })
  }
  function send({ draftId, revision }: Reviewed) {
    void run(async () => {
      const result = await mail.account(a.id).send(draftId, revision, intent.current)
      if (result.state === 'rejected')
        throw Error('Provider rejected the message. Reopen Drafts and check the account.')
      finish(
        a.demo
          ? 'Sent to demo Sent folder'
          : result.state === 'sent'
            ? 'Message sent'
            : result.state === 'submitted'
              ? 'Submitted. Check Sent for confirmation.'
              : 'Send uncertain. Check Sent before retrying.',
      )
    })
  }
  function format(command: string) {
    editor.current?.focus()
    document.execCommand(command)
    change()
  }
  return (
    <Modal wide title="Composer" close={close}>
      <div className="modalhead">
        <h2>
          {reviewed
            ? 'Review message'
            : editing
              ? 'Edit draft'
              : forward
                ? 'Forward'
                : reply
                  ? kind === 'replyAll'
                    ? 'Reply all'
                    : 'Reply'
                  : 'New message'}
        </h2>
        <button type="button" aria-label="Close composer" disabled={busy || loading} onClick={close}>
          <X />
        </button>
      </div>
      <div hidden={!!reviewed}>
        <fieldset disabled={busy || loading}>
          <label className="field">
            From
            <select
              aria-label="From"
              value={a.id + '|' + from}
              onChange={(e) => {
                const [id, sender] = e.target.value.split('|')
                const account = accounts.find((ac) => ac.id === id)
                if (!account || !sender) return
                if (a.id !== id) {
                  if (dirty.current || saved.current) {
                    setError('Close this draft and start a new message to switch mailboxes.')
                    return
                  }
                  setAccount(account)
                  if (editor.current)
                    editor.current.innerText = account.signature ? '\n\n' + account.signature : ''
                } else change()
                setFrom(sender)
              }}
            >
              {(m ? [a] : accounts).map((ac) =>
                ac.aliases.map((email) => (
                  <option key={ac.id + email} value={ac.id + '|' + email}>
                    {email}
                  </option>
                )),
              )}
            </select>
            <ChevronDown />
          </label>
          <div className="field">
            <span>To</span>
            <input
              aria-label="To"
              // biome-ignore lint/a11y/noAutofocus: whoever opens an empty message types the recipient first
              autoFocus={!m || forward}
              value={to}
              placeholder="Recipients"
              onChange={(e) => {
                setTo(e.target.value)
                change()
              }}
            />
            <button type="button" onClick={() => toggleCc(!showCc)}>
              Cc / Bcc
            </button>
          </div>
          {showCc && (
            <>
              <label className="field">
                Cc
                <input
                  aria-label="Cc"
                  value={cc}
                  onChange={(e) => {
                    setCc(e.target.value)
                    change()
                  }}
                />
              </label>
              <label className="field">
                Bcc
                <input
                  aria-label="Bcc"
                  value={bcc}
                  onChange={(e) => {
                    setBcc(e.target.value)
                    change()
                  }}
                />
              </label>
            </>
          )}
          <label className="field">
            <input
              placeholder="Subject"
              aria-label="Subject"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value)
                change()
              }}
            />
          </label>
        </fieldset>
        {/* biome-ignore lint/a11y/useSemanticElements: a textarea cannot hold bold text and lists */}
        <div
          className="editor"
          contentEditable={!busy}
          ref={editor}
          data-placeholder="Write a message…"
          role="textbox"
          tabIndex={0}
          aria-label="Message body"
          aria-multiline
          onInput={change}
          onDrop={(e) => e.preventDefault()}
          onPaste={(e) => {
            e.preventDefault()
            document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
          }}
        />
        <div className="files">
          {files.map((f, i) => (
            <button
              type="button"
              key={i}
              disabled={busy || loading}
              onClick={() => {
                setFiles(files.filter((_, j) => i !== j))
                change()
              }}
            >
              {f.name} · {size(f.size)} <X />
            </button>
          ))}
        </div>
      </div>
      {reviewed && (
        <section className="review">
          <p>
            From <b>{reviewed.from.email}</b>
          </p>
          {(['to', 'cc', 'bcc'] as const).map((k) =>
            reviewed[k].length ? (
              <p key={k}>
                {k.toUpperCase()} <b>{addresses(reviewed[k])}</b>
              </p>
            ) : null,
          )}
          <h2>{reviewed.subject || '(No subject)'}</h2>
          <div className="plaintext">{reviewed.text}</div>
          {reviewed.files.map((f, i) => (
            <p key={i}>
              {f.name} · {size(f.size)}
            </p>
          ))}
          {a.demo && <p>Demo only. No external email will be delivered.</p>}
        </section>
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <footer>
        {reviewed ? (
          <>
            <button type="button" disabled={busy} onClick={() => setReviewed(undefined)}>
              Edit
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => send(reviewed)}>
              <Send /> {busy ? 'Sending…' : 'Send now'}
            </button>
          </>
        ) : (
          <>
            <button type="button" aria-label="Discard draft" disabled={busy || loading} onClick={discard}>
              <Trash2 />
            </button>
            {(['bold', 'italic', 'insertUnorderedList'] as const).map((cmd, i) => (
              <button
                type="button"
                key={cmd}
                disabled={busy}
                aria-label={cmd}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => format(cmd)}
              >
                {[<Bold />, <Italic />, <List />][i]}
              </button>
            ))}
            <label className="attach" title="Attach files">
              <Paperclip />
              <input
                aria-label="Attach files"
                type="file"
                multiple
                disabled={busy || loading}
                onChange={(e) => {
                  if (e.target.files) void attach(e.target.files)
                  e.target.value = ''
                }}
              />
            </label>
            <span className="grow" role="status">
              {loading ? 'Reading files…' : status}
            </span>
            {blocked ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (confirm('Save a separate draft? The provider may already have a copy.')) {
                    saved.current = undefined
                    halt.current = false
                    setBlocked(false)
                    change()
                  }
                }}
              >
                Save as copy
              </button>
            ) : (
              <button type="button" className="primary" disabled={busy || loading} onClick={prepare}>
                Review <Send />
              </button>
            )}
          </>
        )}
      </footer>
    </Modal>
  )
}
