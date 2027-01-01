import { Bold, ChevronDown, Italic, List, Paperclip, Send, Trash2, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Modal } from "./common.tsx";
import { type Composing, type ComposingMessage, isBusy } from "./composing.ts";
import { useModel, useSend } from "./page.ts";
import { addresses, size } from "./words.ts";

const kinds = { new: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward" };
const STYLES = [
  ["bold", Bold],
  ["italic", Italic],
  ["insertUnorderedList", List],
] as const;
type Tell = (message: ComposingMessage) => void;
export function Compose({ composer, model: c }: { composer: number; model: Composing }) {
  const { accounts } = useModel().info,
    send = useSend();
  const { original: m, kind } = c.start,
    { account: a, from, files, reviewed, blocked, first, loading, dirty } = c,
    busy = !!c.waiting,
    editing = !!m?.draftId;
  const tell: Tell = (message) => send({ is: "composing", composer, message });
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = editor.current;
    if (!el) return;
    // oxlint-disable-next-line mail/html-sinks -- `safe` on the server has cleaned the draft, and it must be editable
    if (first.html) el.innerHTML = first.html;
    else el.innerText = first.text;
    if (kind.startsWith("reply") || editing) el.focus();
  }, [first, kind, editing]);
  useEffect(() => {
    if (!dirty) return;
    const before = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);
  const close = () => tell({ is: "closed" }),
    typed = (field: "to" | "cc" | "bcc" | "subject") => ({
      value: c[field],
      onChange: (e: { target: { value: string } }) =>
        tell({ is: "typed", field, value: e.target.value }),
    });
  function format(command: string) {
    editor.current?.focus();
    document.execCommand(command);
    tell({ is: "written" });
  }
  return (
    <Modal wide title="Composer" close={close}>
      <div className="modalhead">
        <h2>{reviewed ? "Review message" : editing ? "Edit draft" : kinds[kind]}</h2>
        <button type="button" aria-label="Close composer" disabled={isBusy(c)} onClick={close}>
          <X />
        </button>
      </div>
      <div hidden={!!reviewed}>
        <fieldset disabled={isBusy(c)}>
          <label className="field">
            From
            <select
              aria-label="From"
              value={a.id + "|" + from}
              onChange={(e) => {
                const [id, sender] = e.target.value.split("|");
                const account = accounts.find((ac) => ac.id === id);
                if (account && sender) tell({ is: "senderChosen", account, from: sender });
              }}
            >
              {(m ? [a] : accounts).map((ac) =>
                ac.aliases.map((email) => (
                  <option key={ac.id + email} value={ac.id + "|" + email}>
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
              // Whoever opens an empty message types the recipient first.
              autoFocus={!m || kind === "forward"}
              placeholder="Recipients"
              {...typed("to")}
            />
            <button type="button" onClick={() => tell({ is: "ccToggled" })}>
              Cc / Bcc
            </button>
          </div>
          {c.showCc && (
            <>
              <label className="field">
                Cc
                <input aria-label="Cc" {...typed("cc")} />
              </label>
              <label className="field">
                Bcc
                <input aria-label="Bcc" {...typed("bcc")} />
              </label>
            </>
          )}
          <label className="field">
            <input placeholder="Subject" aria-label="Subject" {...typed("subject")} />
          </label>
        </fieldset>
        {/* No textarea, because that cannot hold bold text and lists. */}
        <div
          className="editor"
          contentEditable={!busy}
          ref={editor}
          data-placeholder="Write a message…"
          role="textbox"
          tabIndex={0}
          aria-label="Message body"
          aria-multiline
          onInput={() => tell({ is: "written" })}
          onDrop={(e) => e.preventDefault()}
          onPaste={(e) => {
            e.preventDefault();
            document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
          }}
        />
        <div className="files">
          {files.map((f, i) => (
            <button
              type="button"
              key={i}
              disabled={isBusy(c)}
              onClick={() => tell({ is: "fileRemoved", index: i })}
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
          {(["to", "cc", "bcc"] as const).map((k) =>
            reviewed[k].length ? (
              <p key={k}>
                {k.toUpperCase()} <b>{addresses(reviewed[k])}</b>
              </p>
            ) : null,
          )}
          <h2>{reviewed.subject || "(No subject)"}</h2>
          <div className="plaintext">{reviewed.text}</div>
          {reviewed.files.map((f, i) => (
            <p key={i}>
              {f.name} · {size(f.size)}
            </p>
          ))}
          {a.demo && <p>Demo only. No external email will be delivered.</p>}
        </section>
      )}
      {(c.error || blocked) && (
        <div role="alert" className="error">
          {c.error || blocked}
        </div>
      )}
      <footer>
        {reviewed ? (
          <>
            <button type="button" disabled={busy} onClick={() => tell({ is: "edited" })}>
              Edit
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => tell({ is: "sendAsked" })}
            >
              <Send /> {busy ? "Sending…" : "Send now"}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              aria-label="Discard draft"
              disabled={isBusy(c)}
              onClick={() => {
                if (confirm("Discard this draft and its attachments?")) tell({ is: "discarded" });
              }}
            >
              <Trash2 />
            </button>
            {STYLES.map(([cmd, Picture]) => (
              <button
                type="button"
                key={cmd}
                disabled={busy}
                aria-label={cmd}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => format(cmd)}
              >
                <Picture />
              </button>
            ))}
            <label className="attach" title="Attach files">
              <Paperclip />
              <input
                aria-label="Attach files"
                type="file"
                multiple
                disabled={isBusy(c)}
                onChange={(e) => {
                  if (e.target.files) tell({ is: "attached", files: [...e.target.files] });
                  e.target.value = "";
                }}
              />
            </label>
            <span className="grow" role="status">
              {loading ? "Reading files…" : c.status}
            </span>
            {blocked ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (confirm("Save a separate draft? The provider may already have a copy."))
                    tell({ is: "copyWanted" });
                }}
              >
                Save as copy
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={isBusy(c)}
                onClick={() => tell({ is: "reviewAsked" })}
              >
                Review <Send />
              </button>
            )}
          </>
        )}
      </footer>
    </Modal>
  );
}
