import { createRoot } from "react-dom/client";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  LayoutDashboard,
  Users,
  Building2,
  Columns3,
  MessageSquare,
  SquareCheckBig,
  ChartNoAxesCombined,
  Search,
  Plus,
  ArrowRight,
  ArrowUpRight,
  LogOut,
  Menu,
  X,
  Download,
  Upload,
  Clock3,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  History,
  Pencil,
  CheckCheck,
} from "lucide-react";
import {
  CrmClient,
  day,
  openTasks,
  closed,
  channels,
  kinds,
  type Workspace,
  type Kind,
  type Row,
  type Preview,
  type Change,
} from "../src/client.js";
import {
  Avatar,
  Board,
  Queue,
  Timeline,
  money,
  shortDate,
} from "../src/views.js";
import "./style.css";
type Page = Kind | "Today" | "Reports";
const labels = {
  Today: "Today",
  people: "People",
  companies: "Companies",
  deals: "Pipeline",
  interactions: "Interactions",
  tasks: "Follow-ups",
  Reports: "Reports",
};
const singular = {
  people: "person",
  companies: "company",
  deals: "deal",
  interactions: "interaction",
  tasks: "follow-up",
};
const icons = {
  Today: LayoutDashboard,
  people: Users,
  companies: Building2,
  deals: Columns3,
  interactions: MessageSquare,
  tasks: SquareCheckBig,
  Reports: ChartNoAxesCombined,
};
const pages = Object.keys(labels) as Page[];
const fragment = new URLSearchParams(location.hash.slice(1)).get("token");
if (fragment) {
  sessionStorage.setItem("crm", fragment);
  history.replaceState({}, "", location.pathname);
}
const api = new CrmClient("", sessionStorage.getItem("crm") ?? "");
function signOut() {
  sessionStorage.removeItem("crm");
  location.reload();
}
function Modal({
  close,
  children,
}: {
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <button className="exit" aria-label="Close" onClick={close}>
        <X size={19} />
      </button>
      {children}
    </dialog>
  );
}
const logo = (
  <div className="logo">
    <svg width="29" height="29" viewBox="0 0 32 32" fill="currentColor">
      <path d="M0 28 13 4h7L7 28zM11 28l11-20 4 7-7 13zM23 28l5-9 4 9z" />
    </svg>
    Agent CRM
  </div>
);
type Focus = {
  kind: Kind;
  r?: any;
  mode: "view" | "edit" | "history";
  defaults?: any;
};
function App() {
  const [w, setW] = useState<Workspace>(),
    [error, setError] = useState(""),
    [page, go] = useState<Page>("Today"),
    [focus, show] = useState<Focus>(),
    [menu, setMenu] = useState(false),
    [nav, setNav] = useState(false),
    [q, search] = useState(""),
    [pipeline, pipe] = useState<keyof Workspace["pipelines"]>("Sales"),
    [tab, select] = useState("Open"),
    [importing, setImport] = useState(false),
    [preview, setPreview] = useState<Preview>(),
    [csv, file] = useState(""),
    [busy, setBusy] = useState(false),
    [changes, history] = useState<Change[]>([]),
    [notice, say] = useState("");
  const finder = useRef<HTMLInputElement>(null);
  const lastRequest = useRef(0);
  const reload = async () => {
    const serial = ++lastRequest.current;
    try {
      const next = await api.workspace();
      if (serial === lastRequest.current) setW(next);
    } catch (e: any) {
      if (e.status === 401) setW(undefined);
      throw e;
    }
  };
  useEffect(() => {
    if (!w) return;
    const sync = () => {
      if (!document.hidden) reload().catch((e) => setError(e.message));
    };
    const timer = setInterval(sync, 20000);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [!!w]);
  useEffect(() => {
    reload().catch((e) => setError(e.message));
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenu(false);
        setNav(false);
        search("");
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        finder.current?.focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => say(""), 3000);
      return () => clearTimeout(t);
    }
  }, [notice]);
  if (!w)
    return (
      <main className="login">
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            sessionStorage.setItem(
              "crm",
              String(new FormData(e.currentTarget).get("token")).trim(),
            );
            location.reload();
          }}
        >
          {logo}
          <h2>Sign in to your workspace</h2>
          <label>
            Access token
            <input name="token" type="password" required />
          </label>
          <button className="primary">
            Sign in <ArrowRight size={16} />
          </button>
          {error && <small>{error}</small>}
        </form>
      </main>
    );
  const viewer = w.me.role === "viewer";
  const close = () => {
    show(undefined);
    setImport(false);
    setPreview(undefined);
    setError("");
  };
  function visit(p: Page) {
    go(p);
    select("Open");
    search("");
    setNav(false);
    setMenu(false);
    setError("");
  }
  function open(kind: Kind, r: any) {
    show({ kind, r, mode: "view" });
    search("");
    setMenu(false);
    setError("");
  }
  function edit(kind: Kind, r?: any, defaults?: any) {
    show({ kind, r, defaults, mode: "edit" });
    setMenu(false);
    setError("");
  }
  async function save(fn: () => Promise<unknown>, msg = "Saved") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      close();
      say(msg);
      await reload().catch(() =>
        setError(
          "Saved, but the view could not refresh. Reload to see your changes.",
        ),
      );
    } catch (e: any) {
      setError(e.message);
      await reload().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const tasks = openTasks(w.tasks.filter((t) => t.ownerId === w.me.id));
  const due = tasks.filter((t) => t.due <= day(0, t.timeZone));
  const active = w.deals.filter(
    (d) => !d.archived && !closed.includes(d.stage),
  );
  const missing = active.filter(
    (d) =>
      !w.tasks.some((t) => t.status !== "Done" && t.dealIds?.includes(d.id)),
  );
  const interactions = [...w.interactions].sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
  );
  const matches = kinds.flatMap((k) =>
    w[k]
      .filter((r) =>
        [r.name, r.notes, (r as any).email, (r as any).domain]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
      )
      .map((r) => ({ k, r })),
  );
  const tabs = (options: string[]) => (
    <div className="tabs">
      {options.map((s) => (
        <button
          key={s}
          className={s === tab ? "on" : ""}
          onClick={() => select(s)}
        >
          {s}
        </button>
      ))}
    </div>
  );
  const link = (kind: Kind, r: any) => (
    <button className="item" key={r.id} onClick={() => open(kind, r)}>
      <Avatar name={r.name} />
      <span className="fill">
        <b>{r.name}</b>
        <small>
          {[r.title, r.sector, r.stage, r.email || r.domain, r.due]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </span>
      {r.companyId && (
        <small>{w.companies.find((c) => c.id === r.companyId)?.name}</small>
      )}
      <ArrowUpRight size={16} />
    </button>
  );
  const queue = (rows: Row<"tasks">[]) => (
    <Queue
      workspace={w}
      tasks={rows}
      onOpen={(r) => open("tasks", r)}
      onToggle={(r) =>
        save(
          () =>
            api.update("tasks", r.id, r.version, {
              status: r.status === "Done" ? "Open" : "Done",
            }),
          r.status === "Done" ? "Reopened" : "Follow-up completed",
        )
      }
    />
  );
  const timeline = (rows: Row<"interactions">[]) => (
    <Timeline items={rows} onOpen={(r) => open("interactions", r)} />
  );
  const totals = (deals: Row<"deals">[]) =>
    Array.from(new Set(deals.map((d) => d.currency ?? "USD")))
      .map((c) =>
        money(
          deals
            .filter((d) => d.currency === c)
            .reduce((a, b) => a + (b.amount ?? 0), 0),
          c,
        ),
      )
      .join(" · ") || "—";
  const splits = Object.keys(w.pipelines) as (keyof Workspace["pipelines"])[];
  const stats = (
    <div className="stats panel">
      {(
        [
          ["tasks", "Due & overdue", due.length, Clock3, "rose"],
          ["deals", "Active deals", active.length, BriefcaseBusiness, "mint"],
          [
            "people",
            "People",
            w.people.filter((p) => !p.archived).length,
            Users,
            "violet",
          ],
        ] as const
      ).map(([k, name, n, Icon, c]) => (
        <button
          key={name}
          onClick={() => {
            visit(k);
            if (k === "tasks") select("Due");
          }}
        >
          <span className={"statIcon " + c}>
            <Icon size={21} />
          </span>
          <span>
            <small>{name}</small>
            <strong>{n}</strong>
          </span>
          <ArrowUpRight size={16} />
        </button>
      ))}
    </div>
  );
  const sameCurrency = new Set(active.map((d) => d.currency)).size <= 1;
  const overview = (
    <section className="panel overview">
      <div className="heading">
        <h2>Pipeline value</h2>
        <button aria-label="Open pipeline" onClick={() => visit("deals")}>
          <ArrowUpRight size={18} />
        </button>
      </div>
      <strong>{totals(active)}</strong>
      {sameCurrency && (
        <div className="bar">
          {splits.map((s, i) => (
            <i
              key={s}
              className={"color" + i}
              style={{
                flex: active
                  .filter((d) => d.pipeline === s)
                  .reduce((sum, d) => sum + (d.amount ?? 0), 0),
              }}
            />
          ))}
        </div>
      )}
      {splits.map((s, i) => {
        const list = active.filter((d) => d.pipeline === s);
        return (
          <button
            key={s}
            onClick={() => {
              pipe(s);
              visit("deals");
            }}
          >
            <i className={"color" + i} />
            {s}
            <small>{list.length}</small>
            <b>{totals(list)}</b>
          </button>
        );
      })}
    </section>
  );
  const today = page === "Today";
  return (
    <div
      className="shell"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest(".new")) setMenu(false);
      }}
    >
      <aside className={nav ? "shown" : ""}>
        {logo}
        <small>Workspace</small>
        {pages.map((p) => {
          const Icon = icons[p];
          return (
            <button
              key={p}
              className={p === page ? "selected" : ""}
              onClick={() => visit(p)}
            >
              <Icon size={18} />
              {labels[p]}
              {p === "tasks" && due.length > 0 && <em>{due.length}</em>}
            </button>
          );
        })}
        <div className="identity">
          <Avatar name={w.me.name} />
          <span className="fill">
            <b>{w.me.name}</b>
            <small>{w.me.role}</small>
          </span>
          <button title="Sign out" onClick={signOut}>
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      {nav && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setNav(false)}
        />
      )}
      <main>
        <header>
          <button
            className="mobile"
            onClick={() => setNav(true)}
            aria-label="Navigation"
          >
            <Menu />
          </button>
          <label className="search">
            <Search size={18} />
            <input
              ref={finder}
              placeholder="Search your workspace"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
            {q ? (
              <button onClick={() => search("")}>
                <X size={16} />
              </button>
            ) : (
              <kbd>⌘ K</kbd>
            )}
          </label>
          {!viewer && (
            <div className="new">
              <button className="primary" onClick={() => setMenu(!menu)}>
                <Plus size={17} />
                New
                <ChevronDown size={14} />
              </button>
              {menu && (
                <div className="dropdown">
                  {kinds.map((k) => (
                    <button
                      key={k}
                      onClick={() =>
                        edit(
                          k,
                          undefined,
                          k === "deals" ? { pipeline } : undefined,
                        )
                      }
                    >
                      {singular[k]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </header>
        <article>
          {error && !focus && !importing && <p role="alert">{error}</p>}
          {q ? (
            <>
              <h1>Search results</h1>
              <section className="panel">
                {matches.map(({ k, r }) => link(k, r))}
                {!matches.length && <div className="empty">No results</div>}
              </section>
            </>
          ) : (
            <>
              <div className="title">
                <div>
                  {today && (
                    <small>
                      <CalendarDays size={15} />
                      {new Date().toLocaleDateString("en-US", {
                        weekday: "long",
                        month: "long",
                        day: "numeric",
                      })}
                    </small>
                  )}
                  <h1>
                    {today
                      ? "Welcome back, " + w.me.name.split(" ")[0]
                      : labels[page]}
                  </h1>
                </div>
                {today && !viewer && (
                  <button
                    className="outline"
                    onClick={() => edit("interactions")}
                  >
                    <Plus size={16} />
                    Log interaction
                  </button>
                )}
                {page === "people" && !viewer && (
                  <button className="outline" onClick={() => setImport(true)}>
                    <Upload size={16} />
                    Import CSV
                  </button>
                )}
                {page === "Reports" && (
                  <button
                    className="outline"
                    onClick={() => {
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(
                        new Blob([JSON.stringify(w, null, 2)], {
                          type: "application/json",
                        }),
                      );
                      a.download = "crm.json";
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
                    }}
                  >
                    <Download size={16} />
                    Export JSON
                  </button>
                )}
              </div>
              {today && (
                <>
                  {stats}
                  <div className="grid">
                    <section className="panel">
                      <div className="heading">
                        <h2>My follow-ups</h2>
                        <button className="text" onClick={() => visit("tasks")}>
                          View all <ArrowRight size={14} />
                        </button>
                      </div>
                      {tabs(["Open", "Due", "Upcoming"])}
                      {queue(
                        tab === "Due"
                          ? due
                          : tab === "Upcoming"
                            ? tasks.filter((t) => !due.includes(t))
                            : tasks.slice(0, 8),
                      )}
                      {!viewer && (
                        <button className="add" onClick={() => edit("tasks")}>
                          <Plus size={16} />
                          Add follow-up
                        </button>
                      )}
                    </section>
                    <div className="stack">
                      {overview}
                      <section className="panel">
                        <div className="heading">
                          <h2>Recent interactions</h2>
                          <button
                            aria-label="All interactions"
                            onClick={() => visit("interactions")}
                          >
                            <ArrowRight size={17} />
                          </button>
                        </div>
                        {timeline(interactions.slice(0, 4))}
                      </section>
                    </div>
                  </div>
                </>
              )}
              {page === "Reports" && (
                <>
                  {stats}
                  <div className="grid">
                    <section className="panel">
                      <h2>Deals without a next step ({missing.length})</h2>
                      {missing.map((r) => link("deals", r))}
                      {!missing.length && (
                        <div className="empty">
                          <CheckCheck /> All active deals covered
                        </div>
                      )}
                    </section>
                    {overview}
                  </div>
                </>
              )}
              {page === "tasks" && (
                <section className="panel">
                  {tabs(["Open", "Due", "Waiting", "Done", "Team"])}
                  {queue(
                    tab === "Team"
                      ? w.tasks
                      : tab === "Open"
                        ? tasks
                        : tab === "Due"
                          ? due
                          : w.tasks.filter(
                              (t) => t.ownerId === w.me.id && t.status === tab,
                            ),
                  )}
                </section>
              )}
              {page === "interactions" && (
                <section className="panel">{timeline(interactions)}</section>
              )}
              {(page === "companies" || page === "people") && (
                <section className="panel">
                  {tabs(["Open", "Archived"])}
                  {w[page]
                    .filter((r) => !!r.archived === (tab === "Archived"))
                    .map((r) => link(page, r))}
                  {!w[page].length && (
                    <div className="empty">
                      Use New to add a {singular[page]}.
                    </div>
                  )}
                </section>
              )}
              {page === "deals" && (
                <>
                  <div className="tabs">
                    {splits.map((s) => (
                      <button
                        key={s}
                        className={s === pipeline ? "on" : ""}
                        onClick={() => pipe(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  <Board
                    workspace={w}
                    deals={w.deals.filter((d) => !d.archived)}
                    pipeline={pipeline}
                    onOpen={(r) => open("deals", r)}
                  />
                </>
              )}
            </>
          )}
        </article>
      </main>
      {notice && <div role="status">{notice}</div>}
      {focus && (
        <Modal close={close}>
          <h2>
            {focus.r &&
              w[focus.kind].find((row) => row.id === focus.r.id)?.version !==
                focus.r.version && (
                <button
                  className="outline"
                  onClick={() =>
                    open(
                      focus.kind,
                      w[focus.kind].find((row) => row.id === focus.r.id),
                    )
                  }
                >
                  New revision · reload record
                </button>
              )}
            {focus.mode === "edit"
              ? (focus.r ? "Edit " : "New ") + singular[focus.kind]
              : focus.r.name}
          </h2>
          {error && <p role="alert">{error}</p>}
          {focus.r &&
            w[focus.kind].find((row) => row.id === focus.r.id)?.version !==
              focus.r.version && (
              <button
                className="outline"
                onClick={() =>
                  open(
                    focus.kind,
                    w[focus.kind].find((row) => row.id === focus.r.id),
                  )
                }
              >
                New revision · reload record
              </button>
            )}
          {focus.mode === "edit" ? (
            <Editor
              key={focus.kind}
              w={w}
              focus={focus}
              busy={busy}
              submit={(data) =>
                save(() =>
                  focus.r
                    ? api.update(focus.kind, focus.r.id, focus.r.version, data)
                    : api.create(focus.kind, data),
                )
              }
            />
          ) : focus.mode === "history" ? (
            <>
              {changes.map((c) => (
                <details key={c.version}>
                  <summary>
                    v{c.version} ·{" "}
                    {w.members.find((m) => m.id === c.actor)?.name ?? c.actor} ·{" "}
                    {c.via} · {new Date(c.at).toLocaleString()}
                  </summary>
                  <pre>{JSON.stringify(c.record, null, 2)}</pre>
                </details>
              ))}
            </>
          ) : (
            <Detail
              {...{ w, focus, edit, open, link, viewer }}
              audit={async () => {
                try {
                  history(await api.history(focus.kind, focus.r.id));
                  show({ ...focus, mode: "history" });
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            />
          )}
        </Modal>
      )}
      {importing && (
        <Modal close={close}>
          <h2>Import people</h2>
          <p>CSV header: name,email,company</p>
          <input
            type="file"
            accept=".csv"
            onChange={async (e) => {
              setPreview(undefined);
              setError("");
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const content = await f.text();
                file(content);
                setPreview(await api.importPeople(content));
              } catch (e: any) {
                setError(e.message);
              }
            }}
          />
          {error && <p role="alert">{error}</p>}
          {preview && (
            <>
              <button
                disabled={busy}
                className="primary"
                onClick={() =>
                  save(() => api.importPeople(csv, true), "Import complete")
                }
              >
                Import {preview.rows.filter((r) => r.result === "New").length}{" "}
                new people
              </button>
              {preview.rows.map((r, i) => (
                <p key={i}>
                  {r.name} · {r.email} · {r.result}
                </p>
              ))}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
function Detail({
  w,
  focus,
  edit,
  open,
  link,
  viewer,
  audit,
}: {
  w: Workspace;
  focus: Focus;
  edit: (k: Kind, r?: any, d?: any) => void;
  open: (k: Kind, r: any) => void;
  link: (k: Kind, r: any) => ReactNode;
  viewer: boolean;
  audit: () => void;
}) {
  const { kind, r } = focus;
  const related: Record<Kind, any[]> = {
    people: [],
    companies: [],
    deals: [],
    tasks: [],
    interactions: [],
  };
  const defaults =
    kind === "people"
      ? { personIds: [r.id], companyIds: r.companyId ? [r.companyId] : [] }
      : kind === "companies"
        ? { companyIds: [r.id] }
        : kind === "deals"
          ? { dealIds: [r.id], companyIds: [r.companyId] }
          : {
              ...r,
              name: "",
              notes: "",
              interactionId: kind === "interactions" ? r.id : r.interactionId,
            };
  for (const k of kinds)
    related[k] = (w[k] as any[]).filter((item) => {
      const refs = (a: any, b: any) =>
        [
          a.companyId,
          a.interactionId,
          ...(a.personIds ?? []),
          ...(a.companyIds ?? []),
          ...(a.dealIds ?? []),
          ...(a.roles ?? []).map((p: any) => p.personId),
        ].includes(b.id);
      return refs(item, r) || refs(r, item);
    });
  return (
    <>
      <div className="actions">
        {!viewer && (
          <button className="primary" onClick={() => edit(kind, r)}>
            <Pencil size={15} />
            Edit
          </button>
        )}
        <button className="outline" onClick={audit}>
          <History size={16} />
          History
        </button>
        {!viewer && kind !== "tasks" && (
          <button
            className="outline"
            onClick={() => edit("tasks", undefined, defaults)}
          >
            + Follow-up
          </button>
        )}
        {!viewer && (
          <button
            className="outline"
            onClick={() => edit("interactions", undefined, defaults)}
          >
            + Log
          </button>
        )}
      </div>
      <dl>
        {Object.entries(r)
          .filter(
            ([k, v]) =>
              ![
                "id",
                "version",
                "createdBy",
                "createdAt",
                "updatedAt",
                "name",
                "companyId",
                "roles",
                "interactionId",
                "followUpId",
                "personIds",
                "dealIds",
                "companyIds",
                "team",
              ].includes(k) &&
              v !== null &&
              v !== "",
          )
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                {k === "ownerId"
                  ? w.members.find((m) => m.id === v)?.name
                  : k === "amount"
                    ? money(r.amount, r.currency)
                    : k === "occurredAt"
                      ? new Date(String(v)).toLocaleString()
                      : typeof v === "object"
                        ? JSON.stringify(v)
                        : String(v)}
              </dd>
            </div>
          ))}
      </dl>
      {r.team && (
        <p>
          Restricted deal ·{" "}
          {r.team
            .map((id: string) => w.members.find((m) => m.id === id)?.name)
            .join(", ") || "Creator only"}
        </p>
      )}
      {r.roles?.map((p: any, i: number) => (
        <p key={i}>
          {p.role} · {w.people.find((a) => a.id === p.personId)?.name}
        </p>
      ))}
      {kinds.map(
        (k) =>
          related[k].length > 0 && (
            <section key={k}>
              <h3>{labels[k]}</h3>
              {related[k].map((a) => link(k, a))}
            </section>
          ),
      )}
      <small>
        Updated {new Date(r.updatedAt).toLocaleString()} · v{r.version}
      </small>
    </>
  );
}
function Editor({
  w,
  focus,
  submit,
  busy,
}: {
  w: Workspace;
  focus: Focus;
  submit: (data: any) => void;
  busy: boolean;
}) {
  const { kind: k, r } = focus,
    v = r ?? focus.defaults ?? {};
  const [pipeline, pipe] = useState<keyof Workspace["pipelines"]>(
    v.pipeline ?? "Sales",
  );
  const [stage, setStage] = useState(v.stage ?? w.pipelines[pipeline][0]);
  const [add, setAdd] = useState(false);
  const [roles, setRoles] = useState<{ personId: string; role: string }[]>(
    v.roles ?? [],
  );
  const input = (
    label: string,
    key: string,
    type = "text",
    required = false,
    value = v[key],
  ) => (
    <label>
      {label}
      <input
        type={type}
        name={key}
        required={required}
        defaultValue={value}
        step={type === "number" ? "0.01" : undefined}
        min={type === "number" ? 0 : undefined}
      />
    </label>
  );
  function choose(
    label: string,
    key: string,
    list: readonly (string | { id: string; name: string })[],
    value = v[key],
    required = false,
    multi = false,
  ) {
    return (
      <label>
        {label}
        <select
          name={key}
          multiple={multi}
          required={required}
          defaultValue={value ?? (multi ? [] : "")}
        >
          {!multi && !required && <option value="">None</option>}
          {list.map((o) =>
            typeof o === "string" ? (
              <option key={o}>{o}</option>
            ) : (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ),
          )}
        </select>
      </label>
    );
  }
  const check = (label: string, key: string) => (
    <label className="check">
      <input type="checkbox" name={key} defaultChecked={!!v[key]} />
      {label}
    </label>
  );
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const data: any = Object.fromEntries(form);
    for (const key of ["personIds", "dealIds", "companyIds", "team"])
      if (e.currentTarget.elements.namedItem(key)) data[key] = form.getAll(key);
    for (const key of ["archived", "private"])
      if (e.currentTarget.elements.namedItem(key)) data[key] = form.has(key);
    for (const key of ["companyId", "snoozeUntil", "closeDate"])
      if (data[key] === "") data[key] = null;
    if (data.email === "") data.email = null;
    if (k === "tasks") {
      data.timeZone = r?.timeZone ?? zone;
      if (!r && v.interactionId) data.interactionId = v.interactionId;
    }
    if (k === "deals") {
      data.roles = roles;
      data.pipeline = pipeline;
      data.stage = stage;
      data.amount = Math.round(Number(data.amount) * 100);
      if (!data.restrict) delete data.team;
      delete data.restrict;
    }
    if (k === "interactions") {
      // Preserve seconds and the original UTC offset on note-only edits.
      if (r && data.occurredAt === localMinute) delete data.occurredAt;
      else data.occurredAt = new Date(data.occurredAt).toISOString();
      if (add) {
        data.followUp = {
          name: data.next,
          due: data.due,
          ownerId: data.ownerId,
          timeZone: zone,
        };
        delete data.next;
        delete data.due;
        delete data.ownerId;
      }
    }
    submit(data);
  }
  const stamp = new Date(r?.occurredAt ?? Date.now());
  const localMinute = new Date(+stamp - stamp.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  return (
    <form onSubmit={send}>
      {input(
        k === "people"
          ? "Full name"
          : k === "companies"
            ? "Company name"
            : "Title",
        "name",
        "text",
        true,
      )}
      {k === "companies" && (
        <>
          {input("Domain", "domain")}
          {input("Sector", "sector")}
        </>
      )}
      {k === "people" && (
        <>
          <div className="pair">
            {input("Email", "email", "email")}
            {input("Phone", "phone", "tel")}
          </div>
          {input("Job title", "title")}
        </>
      )}
      {(k === "people" || k === "deals") &&
        choose("Company", "companyId", w.companies, v.companyId, k === "deals")}
      {k === "deals" && (
        <>
          <div className="pair">
            <label>
              Pipeline
              <select
                value={pipeline}
                disabled={!!r}
                onChange={(e) => {
                  const p = e.target.value as typeof pipeline;
                  pipe(p);
                  setStage(w.pipelines[p][0]);
                }}
              >
                {Object.keys(w.pipelines).map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              Stage
              <select value={stage} onChange={(e) => setStage(e.target.value)}>
                {w.pipelines[pipeline].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="pair">
            {input("Value", "amount", "number", true, (v.amount ?? 0) / 100)}
            {choose(
              "Currency",
              "currency",
              ["USD", "EUR", "GBP", "CAD", "AUD", "CHF"],
              v.currency ?? "USD",
              true,
            )}
          </div>
          {input("Expected close", "closeDate", "date")}
          {input("Source", "source")}
          {["Lost", "Passed", "Declined"].includes(stage) &&
            input("Reason", "reason", "text", true)}
          {roles.map((role, i) => (
            <div key={i} className="pair">
              <label>
                Person
                <select
                  required
                  value={role.personId}
                  onChange={(e) =>
                    setRoles(
                      roles.map((p, j) =>
                        i === j ? { ...p, personId: e.target.value } : p,
                      ),
                    )
                  }
                >
                  <option value="">Select</option>
                  {w.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Role
                <input
                  required
                  value={role.role}
                  onChange={(e) =>
                    setRoles(
                      roles.map((p, j) =>
                        i === j ? { ...p, role: e.target.value } : p,
                      ),
                    )
                  }
                />
              </label>
              <button
                aria-label="Remove role"
                type="button"
                onClick={() => setRoles(roles.filter((_, j) => i !== j))}
              >
                <X size={16} />
              </button>
            </div>
          ))}
          <button
            className="outline"
            type="button"
            onClick={() => setRoles([...roles, { personId: "", role: "" }])}
          >
            + Stakeholder
          </button>
          {!r && (
            <>
              {check("Restrict to me and selected members", "restrict")}
              {choose("Additional members", "team", w.members, [], false, true)}
            </>
          )}
        </>
      )}
      {k === "interactions" && (
        <div className="pair">
          {choose("Channel", "channel", channels, v.channel ?? "Meeting", true)}
          {input("When", "occurredAt", "datetime-local", true, localMinute)}
        </div>
      )}
      {(k === "tasks" || k === "interactions") && (
        <>
          <small>Hold Ctrl or ⌘ to select multiple links.</small>
          {choose("People", "personIds", w.people, v.personIds, false, true)}
          {choose(
            "Companies",
            "companyIds",
            w.companies,
            v.companyIds,
            false,
            true,
          )}
          {!r &&
            (k === "interactions" || !v.interactionId) &&
            choose("Deals", "dealIds", w.deals, v.dealIds, false, true)}
          {!r &&
            (k === "tasks" && v.interactionId && v.private ? (
              <small>
                This follow-up inherits the private interaction’s visibility.
              </small>
            ) : (
              check("Private to me", "private")
            ))}
        </>
      )}
      <label>
        Notes
        <textarea rows={3} name="notes" defaultValue={v.notes} />
      </label>
      {k === "tasks" && (
        <>
          <div className="pair">
            {input("Due", "due", "date", true, v.due ?? day())}
            {input("Snooze until", "snoozeUntil", "date")}
          </div>
          <div className="pair">
            {choose(
              "Status",
              "status",
              ["Open", "Waiting", "Done"],
              v.status ?? "Open",
              true,
            )}
            {choose(
              "Priority",
              "priority",
              ["Normal", "High"],
              v.priority ?? "Normal",
              true,
            )}
          </div>
        </>
      )}
      {k === "interactions" && !r && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={add}
              onChange={(e) => setAdd(e.target.checked)}
            />
            Create a follow-up
          </label>
          {add && (
            <>
              {input("Next action", "next", "text", true)}
              {input("Due", "due", "date", true, day(1))}
            </>
          )}
        </>
      )}
      {(k !== "interactions" || add) &&
        choose("Owner", "ownerId", w.members, v.ownerId ?? w.me.id, true)}
      {r &&
        ["deals", "people", "companies"].includes(k) &&
        check("Archived", "archived")}
      <button disabled={busy} className="primary">
        Save {singular[k]}
      </button>
    </form>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
