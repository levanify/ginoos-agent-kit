import {
  Archive,
  FilePenLine,
  Folder,
  Inbox,
  Layers,
  MailCheck,
  PanelsTopLeft,
  PenSquare,
  Plus,
  Send,
  Settings,
  ShieldAlert,
  Star,
  Trash2,
} from "lucide-react";
import type { Overview, Query } from "../src/types.ts";
import { Avatar, Icon, ProviderIcon } from "./common.tsx";
import { useModel, useSend } from "./page.ts";

const folders = [
  ["inbox", "Inbox", Inbox],
  ["starred", "Starred", Star],
  ["sent", "Sent", Send],
  ["drafts", "Drafts", FilePenLine],
  ["archive", "Archive", Archive],
  ["all", "All mail", Layers],
  ["junk", "Junk", ShieldAlert],
  ["trash", "Trash", Trash2],
] as const;
/** What the list shows, in the words of the navigation. */
export function titleOf(q: Query, info: Overview) {
  if (q.tag)
    return (
      info.accounts.find((a) => a.id === q.accountId)?.collections.find((c) => c.id === q.tag)
        ?.name ?? ""
    );
  return (!q.q && folders.find(([k]) => k === q.folder)?.[1]) || "Search results";
}
export function Sidebar() {
  const { info, q } = useModel(),
    send = useSend();
  const navigate = (query: Query) => send({ is: "navigated", q: query }),
    compose = () => send({ is: "composeWanted", kind: "new" }),
    manage = () => send({ is: "dialogShown", dialog: "accounts" });
  const { accounts } = info,
    collections = accounts.flatMap((a) => a.collections.map((c) => ({ ...c, a })));
  return (
    <aside>
      <div className="brand">
        <span>
          <MailCheck />
        </span>
        Agent Mail
      </div>
      <button type="button" className="primary compose" onClick={compose}>
        <PenSquare />
        Compose <kbd>C</kbd>
      </button>
      <nav aria-label="Mailboxes">
        {folders.map(([k, name, Glyph]) => (
          <button
            type="button"
            key={k}
            className={!q.tag && q.folder === k ? "active" : ""}
            onClick={() => navigate({ folder: k, accountId: q.accountId })}
          >
            <Glyph />
            {name}
            {!q.accountId && !!info.counts[k] && <strong>{info.counts[k]}</strong>}
          </button>
        ))}
        <h4>
          Accounts
          <Icon title="Add account" click={manage}>
            <Plus />
          </Icon>
        </h4>
        <button
          type="button"
          className={!q.accountId ? "chosen" : ""}
          onClick={() => navigate({ folder: "inbox" })}
        >
          <PanelsTopLeft />
          All accounts
        </button>
        {accounts.map((a) => (
          <button
            type="button"
            key={a.id}
            title={a.email}
            className={a.id === q.accountId ? "chosen" : ""}
            onClick={() => navigate({ accountId: a.id, folder: "inbox" })}
          >
            <ProviderIcon provider={a.provider} />
            <span className="cut">{a.name}</span>
            {a.error && "!"}
          </button>
        ))}
        {collections.length > 0 && <h4>Labels & folders</h4>}
        {collections.map(({ name, id, kind, a }, i) => (
          <button
            type="button"
            key={a.id + id}
            title={a.name}
            className={q.tag === id && q.accountId === a.id ? "active" : ""}
            onClick={() => navigate({ tag: id, accountId: a.id })}
          >
            {kind === "folder" ? <Folder /> : <i className={"dot color" + (i % 5)} />}
            <span className="cut">{name}</span>
          </button>
        ))}
      </nav>
      <div className="profile">
        <Avatar name={info.demo ? "Alex Morgan" : accounts[0]?.name || "Me"} />
        <span className="cut">
          {info.demo ? "Alex Morgan" : "Accounts"}
          <small>{info.demo ? "Demo mailbox" : accounts.length + " connected"}</small>
        </span>
        <Icon title="Account settings" click={manage}>
          <Settings />
        </Icon>
      </div>
    </aside>
  );
}
