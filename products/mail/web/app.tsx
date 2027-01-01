import { Keyboard, Menu, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Accounts } from "./accounts.tsx";
import { Icon } from "./common.tsx";
import { Compose } from "./compose.tsx";
import { Filters, Organize, Shortcuts } from "./dialogs.tsx";
import { List } from "./list.tsx";
import { useModel, useSend } from "./page.ts";
import { Reader } from "./reader.tsx";
import { Sidebar } from "./sidebar.tsx";
import { type Event, keys, type Model } from "./state.ts";
import "./style.css";

const EVERY = 30000;
type Send = (event: Event) => void;
/** The keys of the page, unless the person writes or a dialog is open. */
const pressed = (e: KeyboardEvent, model: Model, send: Send) => {
  const isElsewhere = model.dialog || model.composing || e.isComposing || e.repeat;
  if (isElsewhere || e.altKey || e.ctrlKey || e.metaKey || !Object.hasOwn(keys, e.key)) return;
  if (e.target instanceof Element && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  e.preventDefault();
  send({ is: "pressed", key: e.key });
};
function Header({ model, send }: { model: Model; send: Send }) {
  const { info, q, term, syncing } = model;
  const show = (dialog: Model["dialog"]) => () => send({ is: "dialogShown", dialog });
  return (
    <header>
      <button
        type="button"
        className="hamburger"
        onClick={() => send({ is: "navShown", nav: true })}
        aria-label="Navigation"
      >
        <Menu />
      </button>
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          const folder = term ? "all" : "inbox";
          send({ is: "navigated", q: { q: term, accountId: q.accountId, folder } });
        }}
      >
        <Search />
        <input
          aria-label="Search mail"
          placeholder="Search mail"
          value={term}
          onChange={(e) => send({ is: "termTyped", term: e.target.value })}
        />
        {term ? (
          <Icon
            title="Clear search"
            click={() => send({ is: "navigated", q: { folder: "inbox" } })}
          >
            <X />
          </Icon>
        ) : (
          <kbd>/</kbd>
        )}
        <button
          type="button"
          className="icon"
          title="Search filters"
          aria-label="Search filters"
          onClick={show("filters")}
        >
          <SlidersHorizontal />
        </button>
      </form>
      <div className="topright">
        {info.demo && (
          <span className="demo">
            <i />
            Demo
          </span>
        )}
        <Icon title="Keyboard shortcuts" click={show("keys")}>
          <Keyboard />
        </Icon>
        <Icon title="Refresh mail" disabled={syncing} click={() => send({ is: "syncWanted" })}>
          <RefreshCw className={syncing ? "spin" : ""} />
        </Icon>
      </div>
    </header>
  );
}
function Notice({ model: { notice, undo }, send }: { model: Model; send: Send }) {
  return (
    <div role="status" className="snack">
      {notice}
      {undo && notice === undo.label && (
        <button type="button" className="undo" onClick={() => send({ is: "undoWanted" })}>
          Undo
        </button>
      )}
      <Icon title="Dismiss" click={() => send({ is: "noticeClosed" })}>
        <X />
      </Icon>
    </div>
  );
}
function App() {
  const model = useModel(),
    send = useSend();
  const { reading, nav, problem, notice, dialog, composing } = model;
  useEffect(() => {
    if (location.search) history.replaceState(null, "", "/");
    send({ is: "started" });
    const timer = setInterval(() => {
      if (!document.hidden) send({ is: "ticked" });
    }, EVERY);
    return () => clearInterval(timer);
  }, [send]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => pressed(e, model, send);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className={"layout " + (reading ? "reading " : "") + (nav ? "navopen" : "")}>
      {nav && (
        <button
          type="button"
          className="shade"
          onClick={() => send({ is: "navShown", nav: false })}
          aria-label="Hide navigation"
        />
      )}
      <Sidebar />
      <main>
        <Header model={model} send={send} />
        {problem && (
          <div className="problem" role="alert">
            {problem}
            <Icon title="Dismiss error" click={() => send({ is: "problemClosed" })}>
              <X />
            </Icon>
          </div>
        )}
        <div className="panes">
          <List />
          <Reader />
        </div>
      </main>
      {composing && (
        <Compose key={model.turns.composer} composer={model.turns.composer} model={composing} />
      )}
      {dialog === "accounts" && <Accounts />}
      {dialog === "keys" && <Shortcuts />}
      {dialog === "filters" && <Filters />}
      {dialog === "organize" && <Organize />}
      {notice && <Notice model={model} send={send} />}
    </div>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
