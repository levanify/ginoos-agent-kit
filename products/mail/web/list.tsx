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
} from "lucide-react";
import type { Action, Message, Query } from "../src/types.ts";
import { Icon } from "./common.tsx";
import { useModel, useSend } from "./page.ts";
import { titleOf } from "./sidebar.tsx";
import { key, viewOf } from "./state.ts";
import { addresses, missingText, stamp } from "./words.ts";
export function List() {
  const model = useModel(),
    send = useSend();
  const { info, q, page, remote, selected, checked, back } = model,
    before = back.length;
  const navigate = (query: Query) => send({ is: "navigated", q: query }),
    setChecked = (keys: readonly string[]) => send({ is: "checked", keys }),
    searchBodies = (wanted: boolean) => send({ is: "bodiesWanted", remote: wanted }),
    change = (action: Action, items?: Message[]) =>
      send({ is: "changeWanted", action, ...(items && { items }) }),
    manage = () => send({ is: "dialogShown", dialog: "accounts" });
  const { accounts } = info,
    { rows } = viewOf(model),
    missing = accounts
      .filter((a) => !q.accountId || a.id === q.accountId)
      .reduce((sum, a) => sum + (a.missing ?? 0), 0);
  return (
    <section className="list">
      <div className="listtitle">
        <h1>{titleOf(q, info)}</h1>
        <span>{page?.total ?? ""}</span>
        <button
          type="button"
          className={"filter " + (q.unread ? "on" : "")}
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
            ? "Account unavailable · check settings"
            : remote
              ? "Limited to 35 matches per account"
              : "Syncing older messages…"}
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
            {checked.length === rows.length ? "Clear" : "All"}
          </button>
          {checked.length} selected
          <Icon title="Mark selected read" click={() => change({ type: "read", value: true })}>
            <MailOpen />
          </Icon>
          <Icon title="Archive selected" click={() => change({ type: "archive" })}>
            <Archive />
          </Icon>
          <Icon title="Trash selected" click={() => change({ type: "trash" })}>
            <Trash2 />
          </Icon>
        </div>
      )}
      <div className="scrolllist">
        {q.folder === "sent" &&
          info.pending
            ?.filter((s) => !q.accountId || s.accountId === q.accountId)
            .map((s) => (
              <button
                type="button"
                key={s.id}
                className="warning pending"
                onClick={() =>
                  send({ is: "statusWanted", accountId: s.accountId, submission: s.id })
                }
              >
                <b>{s.subject || "(No subject)"}</b>
                {s.state === "checking" ? "Send uncertain" : "Submitted"} · Check again
              </button>
            ))}
        {rows.map((m) => {
          const author = ["drafts", "sent"].includes(m.folder)
            ? "To: " + (addresses(m.to) || "No recipient")
            : m.from.name || m.from.email;
          return (
            <article
              key={key(m)}
              className={
                "row " +
                (key(m) === selected ? "selected " : "") +
                (m.unread ? "unread " : "") +
                (checked.includes(key(m)) ? "checked" : "")
              }
            >
              <input
                aria-label={"Select " + m.subject}
                type="checkbox"
                checked={checked.includes(key(m))}
                onChange={(e) =>
                  setChecked(
                    e.target.checked ? [...checked, key(m)] : checked.filter((k) => k !== key(m)),
                  )
                }
              />
              <button
                type="button"
                className="hit"
                onClick={() => send({ is: "picked", message: m })}
              >
                <span className="rowtop">
                  <span className="cut">{author}</span>
                  <time>{stamp(m.date)}</time>
                </span>
                <span className="subject cut">{m.subject || "(No subject)"}</span>
                <span className="snippet cut">{m.preview}</span>
              </button>
              <div className="rowicons">
                {m.hasFiles && <Paperclip />}
                <Icon
                  title={m.starred ? "Unstar" : "Star"}
                  click={() => change({ type: "star", value: !m.starred }, [m])}
                >
                  <Star className={m.starred ? "gold" : ""} />
                </Icon>
              </div>
            </article>
          );
        })}
        {!rows.length && (
          <div className="empty">
            <Inbox />
            {!page
              ? "Loading mail…"
              : !accounts.length
                ? "Connect an account to begin"
                : "No messages here"}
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
          <Icon
            disabled={!before}
            title="Previous page"
            click={() => send({ is: "turned", to: "previous" })}
          >
            <ChevronLeft />
          </Icon>
          Page {before + 1}
          <Icon
            disabled={!page?.next}
            title="Next page"
            click={() => send({ is: "turned", to: "next" })}
          >
            <ChevronRight />
          </Icon>
        </div>
      )}
    </section>
  );
}
