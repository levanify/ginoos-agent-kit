import { useEffect, useRef, type ReactNode } from 'react'
import { Cloud, Mail } from 'lucide-react'
import { createMail, type Address, type FilePart, type Message, type Provider } from '../src/sdk.ts'
export const mail = createMail()
/** Message ids are unique only within an account. */
/** What a person is told about messages that the provider could not give. */
export const missingText = (count: number) =>
  (count === 1 ? '1 message is' : count + ' messages are') +
  ' missing. The provider could not give ' +
  (count === 1 ? 'it' : 'them') +
  ' yet.'
export const key = (m: Message) => m.accountId + ':' + m.id
export const addresses = (a: Address[]) => a.map((x) => x.email).join(', ')
export const size = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
export const stamp = (n: number) =>
  new Date(n).toLocaleDateString() === new Date().toLocaleDateString()
    ? new Date(n).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    : new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
export function Avatar({ name }: { name: string }) {
  const colors = [
    ['#e1e7fc', '#435eaa'],
    ['#fbe4d5', '#a84c25'],
    ['#d5eee8', '#1a7561'],
    ['#f7dfed', '#9c477a'],
    ['#ebe2fa', '#7349a3'],
  ]
  const [background, color] = colors[[...name].reduce((a, x) => a + x.charCodeAt(0), 0) % colors.length] ?? []
  return (
    <span className="avatar" style={{ background, color }}>
      {name
        .split(/[ .@]+/)
        .slice(0, 2)
        .map((x) => x[0]?.toUpperCase())}
    </span>
  )
}
export function Icon({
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
export function ProviderIcon({ provider: p }: { provider: Provider }) {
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
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    el?.showModal()
    return () => el?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      {children}
    </dialog>
  )
}
export function download(f: FilePart) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], { type: 'application/octet-stream' }),
  )
  a.download = f.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
