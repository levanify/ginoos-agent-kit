import { Check, Folder, Tag, X } from "lucide-react";
import type { ReactNode } from "react";
import type { Action } from "../src/types.ts";
import { Icon, Modal } from "./common.tsx";
import { useModel, useSend } from "./page.ts";
import { viewOf } from "./state.ts";
import { written } from "./words.ts";

function Dialog({
  name,
  title,
  close,
  children,
}: {
  name: string;
  title: string;
  close: () => void;
  children: ReactNode;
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
  );
}
/** What can be done from the keyboard. `keys` in web/state.ts says what each key does, here and in the page. */
const shortcuts = [
  ["J / K", "j", "Next / previous"],
  ["C", "c", "Compose"],
  ["R", "r", "Reply"],
  ["A", "a", "Reply all"],
  ["F", "f", "Forward"],
  ["E", "e", "Archive"],
  ["/", "/", "Search"],
  ["?", "?", "Shortcuts"],
  ["Esc", "Escape", "Back"],
] as const;
const useClose = () => {
  const send = useSend();
  return () => send({ is: "dialogShown", dialog: "" });
};
export function Shortcuts() {
  const send = useSend(),
    close = useClose();
  return (
    <Dialog name="keys" title="Keyboard shortcuts" close={close}>
      {shortcuts.map(([shown, key, does]) => (
        <button
          type="button"
          className="shortcut"
          key={key}
          onClick={() => {
            close();
            // The dialog gives the focus back when it is gone. Only then can the search field take it.
            if (key !== "?") setTimeout(() => send({ is: "pressed", key }), 0);
          }}
        >
          {does}
          <kbd>{shown}</kbd>
        </button>
      ))}
    </Dialog>
  );
}
export function Filters() {
  const { q, term } = useModel(),
    send = useSend(),
    close = useClose();
  return (
    <Dialog name="filters" title="Search mail" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            val = (k: string) => written(f, k) || undefined;
          const query = {
            accountId: q.accountId,
            folder: "all" as const,
            q: term,
            subject: val("subject"),
            from: val("from"),
            to: val("to"),
            after: val("after") ? new Date(val("after") + "T00:00").valueOf() : undefined,
            before: val("before") ? new Date(val("before") + "T00:00").valueOf() : undefined,
            files: !!val("files"),
            unread: !!val("unread"),
          };
          send({ is: "navigated", q: query });
          close();
        }}
      >
        <p>Search synced senders, recipients, subjects and previews.</p>
        {(["from", "to", "subject", "after", "before"] as const).map((k) => (
          <label key={k}>
            {k}
            <input
              name={k}
              type={["after", "before"].includes(k) ? "date" : "text"}
              defaultValue={typeof q[k] === "string" ? q[k] : undefined}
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
  );
}
export function Organize() {
  const { current: message, account } = viewOf(useModel()),
    send = useSend(),
    close = useClose();
  if (!message || !account) return null;
  const change = (action: Action) => send({ is: "changeWanted", action, items: [message] });
  return (
    <Dialog name="organize" title="Organize mail" close={close}>
      {account.collections.map((c) => (
        <button
          type="button"
          className="connect"
          key={c.id}
          onClick={() =>
            change(
              c.kind === "folder"
                ? { type: "move", id: c.id }
                : { type: "tag", id: c.id, value: !message.tags.includes(c.id) },
            )
          }
        >
          {c.kind === "folder" ? <Folder /> : <Tag />}
          {c.name}
          {message.tags.includes(c.id) && <Check />}
        </button>
      ))}
      {!account.collections.length && <p>No custom labels or folders in this account.</p>}
    </Dialog>
  );
}
