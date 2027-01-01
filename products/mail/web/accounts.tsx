import { ArrowUpRight, ChevronDown, X } from "lucide-react";
import type { Provider } from "../src/types.ts";
import { Icon, Modal, ProviderIcon } from "./common.tsx";
import { useModel, useSend } from "./page.ts";
import { missingText, written } from "./words.ts";

const providerNames = { gmail: "Gmail", outlook: "Outlook" };
export function Accounts() {
  const { info, accounts } = useModel(),
    send = useSend();
  const organizations = info.organizations ?? [],
    several = organizations.length > 1;
  const close = () => send({ is: "dialogShown", dialog: "" }),
    connect = (provider: Provider, accountId?: string) =>
      send({ is: "connectWanted", provider, ...(accountId && { accountId }) });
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
                .join(" · ")}
              <ChevronDown />
            </summary>
            <p>
              {a.error ||
                (a.synced ? "Last sync " + new Date(a.synced).toLocaleString() : "Sync pending")}
            </p>
            {!!a.missing && <p>{missingText(a.missing)}</p>}
            {a.pushError && <p>Notifications unavailable. Polling for mail.</p>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const name = written(data, "name"),
                  signature = written(data, "signature");
                send({ is: "settingsWanted", accountId: a.id, name, signature });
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
              onClick={() => {
                const question =
                  "Disconnect " +
                  a.email +
                  " and remove its local mail? Revoke app access in your provider settings as well.";
                if (confirm(question)) send({ is: "disconnectWanted", accountId: a.id });
              }}
            >
              Disconnect
            </button>
          </details>
        ))}
        {several && (
          <label>
            Connect a mailbox for
            <select
              value={accounts.organization ?? organizations[0]?.id}
              onChange={(e) => send({ is: "organizationChosen", organization: e.target.value })}
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!info.demo &&
          (["gmail", "outlook"] as const).map((p) => (
            <button
              type="button"
              className="connect"
              key={p}
              disabled={!info.providers.includes(p)}
              onClick={() => connect(p)}
            >
              <ProviderIcon provider={p} />
              Connect {providerNames[p]} {!info.providers.includes(p) && "· setup required"}
              <ArrowUpRight />
            </button>
          ))}
        {accounts.error && <p role="alert">{accounts.error}</p>}
        {!info.demo && (
          <form method="post" action="/access/signout">
            <button type="submit">Sign out</button>
          </form>
        )}
      </section>
    </Modal>
  );
}
