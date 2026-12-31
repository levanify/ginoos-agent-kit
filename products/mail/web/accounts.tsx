import { useState } from 'react'
import { ArrowUpRight, ChevronDown, X } from 'lucide-react'
import type { Overview, Provider } from '../src/sdk.ts'
import { Icon, Modal, ProviderIcon, mail, missingText } from './common.tsx'
const providerNames = { gmail: 'Gmail', outlook: 'Outlook' }
export function Accounts({
  info,
  close,
  refresh,
}: {
  info: Overview
  close: () => void
  refresh: () => void
}) {
  const [error, setError] = useState('')
  const organizations = info.organizations ?? [],
    several = organizations.length > 1
  const [chosen, choose] = useState<string>()
  const organization = chosen ?? organizations[0]?.id
  async function connect(p: Provider, id?: string) {
    try {
      location.assign((await mail.connect(p, id, id || !several ? undefined : organization)).url)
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
              {[a.email, several && organizations.find((o) => o.id === a.organization)?.name]
                .filter(Boolean)
                .join(' · ')}
              <ChevronDown />
            </summary>
            <p>
              {a.error || (a.synced ? 'Last sync ' + new Date(a.synced).toLocaleString() : 'Sync pending')}
            </p>
            {!!a.missing && <p>{missingText(a.missing)}</p>}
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
              <button type="submit" className="primary">
                Save changes
              </button>
            </form>
            {!info.demo && (
              <button type="button" onClick={() => connect(a.provider, a.id)}>
                Reconnect
              </button>
            )}
            <button
              type="button"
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
        {several && (
          <label>
            Connect a mailbox for
            <select value={organization} onChange={(e) => choose(e.target.value)}>
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!info.demo &&
          (['gmail', 'outlook'] as const).map((p) => (
            <button
              type="button"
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
            <button type="submit">Sign out</button>
          </form>
        )}
      </section>
    </Modal>
  )
}
