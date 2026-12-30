import { CalendarDays, Download, Plus, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  CrmError,
  type Kind,
  type Me,
  type Pipeline,
  type Row,
  search,
  type Workspace,
} from "../src/client.ts";
import { Board, Queue, Timeline } from "../src/views.tsx";
import { api, load, signInAgain } from "./api.ts";
import { Dialog, type Focus } from "./dialog.tsx";
import { Header } from "./header.tsx";
import { ImportPeople } from "./import-people.tsx";
import { Outside } from "./login.tsx";
import { Modal } from "./modal.tsx";
import {
  type Draft,
  type Item,
  itemsOf,
  labels,
  type Page,
  singular,
  withoutNames,
} from "./names.ts";
import { RecordLink } from "./record-link.tsx";
import { Sidebar } from "./sidebar.tsx";
import { Tabs } from "./tabs.tsx";
import { type Outlook, outlook, Reports, Today } from "./today.tsx";

const messageOf = (error: unknown) =>
  error instanceof z.ZodError
    ? error.issues
        .map((issue) => `${issue.path.join(".")} ${issue.message}`)
        .join(", ")
    : error instanceof Error
      ? error.message
      : String(error);

/** Whether the session is over, or is somebody else's by now. */
const hasEnded = (error: unknown) =>
  error instanceof CrmError && error.code === "signed_out";
const isRefused = (error: unknown) =>
  error instanceof CrmError && [401, 403].includes(error.status);

/** Loads the workspace, and again when somebody comes back to the page or 20 seconds have passed. */
export function App() {
  const [loaded, setLoaded] = useState<{ me: Me; workspace: Workspace }>();
  const [failure, setFailure] = useState<unknown>();
  const [ended, setEnded] = useState(false);
  const lastRequest = useRef(0);
  const reload = useCallback(async () => {
    const serial = ++lastRequest.current;
    try {
      const next = await load();
      if (serial !== lastRequest.current) return;
      const { id } = next.workspace.me;
      api.member ??= id;
      const theirs = id === api.member;
      if (theirs) setLoaded(next);
      setEnded(!theirs);
      setFailure(undefined);
    } catch (error) {
      if (serial !== lastRequest.current) return;
      // Whoever may not come in any more must not keep looking at what is on the page. It stays hidden until
      // the same member is back, also when the network goes away.
      if (isRefused(error)) setEnded(true);
      setFailure(error);
      throw error;
    }
  }, []);
  useEffect(() => {
    // `failure` has what went wrong.
    const sync = () => {
      if (!document.hidden) reload().catch(() => {});
    };
    sync();
    const timer = setInterval(sync, 20000);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [reload]);
  const message = failure ? messageOf(failure) : "";
  useEffect(() => {
    if (!loaded && hasEnded(failure)) signInAgain();
  }, [failure, loaded]);
  if (loaded)
    return (
      <Desk
        ended={ended}
        end={() => setEnded(true)}
        w={loaded.workspace}
        me={loaded.me}
        stale={message}
        reload={reload}
      />
    );
  const asksToken =
    failure instanceof CrmError && failure.code === "unauthorized";
  return <Outside asksToken={asksToken} message={message} />;
}

/** What one member works on. Somebody else gets their own, because the page is opened again for them. */
function Desk({
  ended,
  end,
  w,
  me,
  stale,
  reload,
}: {
  /** The session is over. Until they sign in again, only a form that is open stays. */
  ended: boolean;
  /** A save found that the session is over. */
  end: () => void;
  w: Workspace;
  me: Me;
  /** Why the page could not be brought up to date. */
  stale: string;
  reload: () => Promise<void>;
}) {
  const [page, setPage] = useState<Page>("Today");
  const [tab, select] = useState("Open");
  const [pipeline, setPipeline] = useState<Pipeline>("Sales");
  const [query, search] = useState("");
  const [menu, setMenu] = useState(false);
  const [focus, setFocus] = useState<Focus>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{
    at: Focus | undefined;
    why: string;
  }>();
  const [notice, say] = useState("");
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenu(false);
      search("");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => say(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const filling = focus?.mode === "import" || focus?.mode === "edit";
  useEffect(() => {
    if (ended && !filling) signInAgain();
  }, [ended, filling]);

  function visit(next: Page, tab = "Open") {
    setPage(next);
    select(tab);
    search("");
    setMenu(false);
    setFailed(undefined);
  }
  function show(next: Focus) {
    setFocus(next);
    search("");
    setFailed(undefined);
  }
  const open = (item: Item) => show({ mode: "view", item });
  const create = (kind: Kind, draft: Draft = {}) =>
    show({ mode: "edit", editing: { kind, draft } });
  function close() {
    setFocus(undefined);
    // What failed after its form was closed is said when no other form is in the way.
    setFailed((now) => (now?.at === focus ? undefined : now));
  }
  async function save(work: () => Promise<unknown>, done = "Saved") {
    if (busy) return;
    setBusy(true);
    setFailed(undefined);
    try {
      await work();
      // Another dialog may be open by now, and is not the one that was saved.
      setFocus((now) => (now === focus ? undefined : now));
      say(done);
    } catch (error) {
      if (hasEnded(error)) end();
      else setFailed({ at: focus, why: messageOf(error) });
    } finally {
      setBusy(false);
    }
    // `stale` says it when this fails.
    await reload().catch(() => {});
  }
  async function audit(item: Item) {
    try {
      const changes = await api.history(item.kind, item.record.id);
      setFocus((now) =>
        now === focus ? { mode: "history", item, changes } : now,
      );
    } catch (error) {
      setFailed({ at: focus, why: messageOf(error) });
    }
  }

  const writes = w.me.role === "editor";
  const numbers = outlook(w);
  const queue = (tasks: Row<"tasks">[]) => (
    <Queue
      workspace={w}
      tasks={tasks}
      onOpen={(record) => open({ kind: "tasks", record })}
      onToggle={(task) => {
        const done = task.status === "Done";
        void save(
          () =>
            api.update("tasks", task.id, task.version, {
              status: done ? "Open" : "Done",
            }),
          done ? "Reopened" : "Follow-up completed",
        );
      }}
    />
  );
  const timeline = (interactions: Row<"interactions">[]) => (
    <Timeline
      items={interactions}
      onOpen={(record) => open({ kind: "interactions", record })}
    />
  );
  const overview = {
    w,
    outlook: numbers,
    visit,
    openPipeline: (chosen = pipeline) => {
      setPipeline(chosen);
      visit("deals");
    },
  };
  const said =
    failed?.why ||
    (stale && `This page could not be brought up to date. ${stale}`);
  const error = failed?.at === focus ? (failed?.why ?? "") : "";
  return (
    <div className="shell">
      {!ended && (
        <Sidebar
          w={w}
          me={me}
          page={page}
          due={numbers.due.length}
          shown={menu}
          visit={visit}
        />
      )}
      {!ended && menu && (
        <button
          type="button"
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setMenu(false)}
        />
      )}
      {!ended && (
        <main>
          <Header
            query={query}
            search={search}
            openMenu={() => setMenu(true)}
            create={
              writes
                ? (kind) => create(kind, kind === "deals" ? { pipeline } : {})
                : undefined
            }
          />
          <article>
            {said && !focus && <p role="alert">{said}</p>}
            {query ? (
              <Found w={w} query={query} open={open} />
            ) : (
              <>
                <div className="title">
                  <Title page={page} name={w.me.name} />
                  {page === "Today" && writes && (
                    <button
                      type="button"
                      className="outline"
                      onClick={() => create("interactions")}
                    >
                      <Plus size={16} />
                      Log interaction
                    </button>
                  )}
                  {page === "people" && writes && (
                    <button
                      type="button"
                      className="outline"
                      onClick={() => show({ mode: "import" })}
                    >
                      <Upload size={16} />
                      Import CSV
                    </button>
                  )}
                  {page === "Reports" && (
                    <button
                      type="button"
                      className="outline"
                      onClick={() => download(w)}
                    >
                      <Download size={16} />
                      Export JSON
                    </button>
                  )}
                </div>
                {page === "Today" && (
                  <Today
                    {...overview}
                    tab={tab}
                    select={select}
                    addTask={writes ? () => create("tasks") : undefined}
                    queue={queue}
                    timeline={timeline}
                  />
                )}
                {page === "Reports" && <Reports {...overview} open={open} />}
                {page === "tasks" && (
                  <section className="panel">
                    <Tabs
                      options={["Open", "Due", "Waiting", "Done", "Team"]}
                      chosen={tab}
                      choose={select}
                    />
                    {queue(tasksOf(tab, w, numbers))}
                  </section>
                )}
                {page === "interactions" && (
                  <section className="panel">
                    {timeline(numbers.interactions)}
                  </section>
                )}
                {(page === "companies" || page === "people") && (
                  <section className="panel">
                    <Tabs
                      options={["Open", "Archived"]}
                      chosen={tab}
                      choose={select}
                    />
                    {itemsOf(w)
                      .filter(
                        ({ kind, record }: { kind: Kind; record: Draft }) =>
                          kind === page &&
                          !!record.archived === (tab === "Archived"),
                      )
                      .map((item) => (
                        <RecordLink
                          key={item.record.id}
                          w={w}
                          item={item}
                          open={open}
                        />
                      ))}
                    {!w[page].length && (
                      <div className="empty">
                        Use New to add a {singular[page]}.
                      </div>
                    )}
                  </section>
                )}
                {page === "deals" && (
                  <>
                    <Tabs
                      options={["Sales", "Investment", "Fundraising"]}
                      chosen={pipeline}
                      choose={setPipeline}
                    />
                    <Board
                      workspace={w}
                      deals={w.deals.filter((deal) => !deal.archived)}
                      pipeline={pipeline}
                      onOpen={(record) => open({ kind: "deals", record })}
                    />
                  </>
                )}
              </>
            )}
          </article>
        </main>
      )}
      {notice && <div role="status">{notice}</div>}
      {focus && (
        <Modal close={close} ended={ended} name={w.me.name}>
          {focus.mode === "import" ? (
            <ImportPeople
              ended={ended}
              busy={busy}
              error={error}
              commit={(csv) =>
                void save(() => api.importPeople(csv, true), "Import complete")
              }
            />
          ) : (
            <Dialog
              w={ended ? withoutNames(w) : w}
              focus={focus}
              error={error}
              busy={busy}
              show={show}
              save={(work) => void save(work)}
              audit={(item) => void audit(item)}
            />
          )}
        </Modal>
      )}
    </div>
  );
}

function Title({ page, name }: { page: Page; name: string }) {
  if (page !== "Today")
    return (
      <div>
        <h1>{labels[page]}</h1>
      </div>
    );
  return (
    <div>
      <small>
        <CalendarDays size={15} />
        {new Date().toLocaleDateString("en-US", {
          weekday: "long",
          month: "long",
          day: "numeric",
        })}
      </small>
      <h1>Welcome back, {name.split(" ")[0]}</h1>
    </div>
  );
}

function Found({
  w,
  query,
  open,
}: {
  w: Workspace;
  query: string;
  open: (item: Item) => void;
}) {
  const names = new Map(w.companies.map(({ id, name }) => [id, name]));
  const found = search(
    itemsOf(w),
    query,
    ({ record }) => record,
    (id) => names.get(id),
  );
  return (
    <>
      <h1>Search results</h1>
      <section className="panel">
        {found.map((item) => (
          <RecordLink key={item.record.id} w={w} item={item} open={open} />
        ))}
        {!found.length && <div className="empty">No results</div>}
      </section>
    </>
  );
}

function tasksOf(tab: string, w: Workspace, { tasks, due }: Outlook) {
  if (tab === "Team") return w.tasks;
  if (tab === "Open") return tasks;
  if (tab === "Due") return due;
  return w.tasks.filter(
    (task) => task.ownerId === w.me.id && task.status === tab,
  );
}

function download(w: Workspace) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(w, null, 2)], { type: "application/json" }),
  );
  link.download = "crm.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
