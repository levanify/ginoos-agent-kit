import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Forward,
  Mail,
  MailOpen,
  PenSquare,
  Reply,
  ReplyAll,
  Star,
  Tag,
  Trash2,
  Undo2,
} from "lucide-react";
import type { Action, Detail, Draft } from "../src/types.ts";
import { Avatar, Icon, ProviderIcon } from "./common.tsx";
import { Letter } from "./letter.tsx";
import { useModel, useSend } from "./page.ts";
import { key, viewOf } from "./state.ts";
import { addresses, stamp } from "./words.ts";
export function Reader() {
  const model = useModel(),
    send = useSend();
  const { detail, thread } = model,
    { rows, index, current, account } = viewOf(model),
    count = rows.length;
  const change = (action: Action) => send({ is: "changeWanted", action }),
    /** `new` with a draft continues that draft. */
    compose = (kind: Draft["kind"], draft?: Detail) =>
      send({ is: "composeWanted", kind, ...(draft && { draft }) });
  return (
    <section className="reader">
      <div className="toolbar">
        <button
          type="button"
          className="back"
          aria-label="Back to list"
          onClick={() => send({ is: "listShown" })}
        >
          <ArrowLeft />
        </button>
        {current && (
          <>
            {current.folder !== "drafts" && (
              <>
                {["archive", "trash", "junk", "other"].includes(current.folder) ? (
                  <Icon title="Move to inbox" click={() => change({ type: "restore" })}>
                    <Undo2 />
                  </Icon>
                ) : (
                  <Icon title="Archive" click={() => change({ type: "archive" })}>
                    <Archive />
                  </Icon>
                )}
                <Icon
                  title={current.unread ? "Mark read" : "Mark unread"}
                  click={() => change({ type: "read", value: current.unread })}
                >
                  {current.unread ? <MailOpen /> : <Mail />}
                </Icon>
                {current.folder !== "trash" && (
                  <Icon title="Move to trash" click={() => change({ type: "trash" })}>
                    <Trash2 />
                  </Icon>
                )}
                <div className="divider" />
                <Icon
                  title="Organize"
                  click={() => send({ is: "dialogShown", dialog: "organize" })}
                >
                  <Tag />
                </Icon>
                <Icon
                  title={current.starred ? "Unstar message" : "Star message"}
                  click={() => change({ type: "star", value: !current.starred })}
                >
                  <Star className={current.starred ? "gold" : ""} />
                </Icon>
              </>
            )}
            <span className="spacer" />
            <span>
              {index + 1} of {count}
            </span>
            <Icon
              title="Previous message"
              click={() => send({ is: "pressed", key: "k" })}
              disabled={index < 1}
            >
              <ChevronLeft />
            </Icon>
            <Icon
              title="Next message"
              click={() => send({ is: "pressed", key: "j" })}
              disabled={index === count - 1}
            >
              <ChevronRight />
            </Icon>
          </>
        )}
      </div>
      {detail &&
      current &&
      account &&
      detail.accountId === current.accountId &&
      detail.thread === current.thread ? (
        <div key={key(detail)} className="paper">
          <div className="context">
            <ProviderIcon provider={account.provider} />
            {account.email}
            {account.collections
              .filter((c) => (detail.id === current.id ? current : detail).tags.includes(c.id))
              .map((c) => (
                <span className="chip" key={c.id}>
                  {c.name}
                </span>
              ))}
          </div>
          <h2>{detail.subject || "(No subject)"}</h2>
          {thread
            .filter((m) => m.id !== detail.id)
            .map((m) => (
              <button
                type="button"
                className="collapsed"
                key={m.id}
                onClick={() => send({ is: "otherWanted", message: m })}
              >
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
                  To {addresses(detail.to) || "undisclosed recipients"} <ChevronDown />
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
          <Letter m={detail} />
          <div className="actions">
            {detail.draftId ? (
              <button type="button" className="primary" onClick={() => compose("new", detail)}>
                <PenSquare />
                Edit draft
              </button>
            ) : (
              <>
                <button type="button" onClick={() => compose("reply")}>
                  <Reply />
                  Reply
                </button>
                <button type="button" onClick={() => compose("replyAll")}>
                  <ReplyAll />
                  Reply all
                </button>
                <button type="button" onClick={() => compose("forward")}>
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
          {current ? "Opening message…" : "Select a message to read"}
        </div>
      )}
    </section>
  );
}
