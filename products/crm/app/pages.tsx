/** What stands in the middle: the page that was chosen, or what a search finds. */
import { CalendarDays, Download, Plus, Upload } from "lucide-react";
import type { Workspace } from "../src/model.ts";
import { search } from "../src/search.ts";
import { Board } from "../src/views.tsx";
import { download } from "./browser.ts";
import { Interactions, Tasks } from "./lists.tsx";
import { type Draft, itemsOf, labels, type Page, singular } from "./names.ts";
import { type Outlook, tasksOf } from "./outlook.ts";
import { RecordLink } from "./record-link.tsx";
import type { Model } from "./model.ts";
import { tell } from "./store.ts";
import { Tabs } from "./tabs.tsx";
import { Reports, Today } from "./today.tsx";

interface Shown {
  readonly model: Model;
  readonly w: Workspace;
  readonly outlook: Outlook;
}
const chooseTab = (tab: string) => tell({ is: "choose tab", tab });

export function PageOf({ model, w, outlook }: Shown) {
  const { page, tab, pipeline, query } = model;
  if (query) return <Found w={w} query={query} />;
  return (
    <>
      <div className="title">
        <Title page={page} name={w.me.name} />
        <Extra page={page} w={w} />
      </div>
      {page === "Today" && <Today w={w} outlook={outlook} tab={tab} />}
      {page === "Reports" && <Reports w={w} outlook={outlook} />}
      {page === "tasks" && (
        <section className="panel">
          <Tabs
            options={["Open", "Due", "Waiting", "Done", "Team"]}
            chosen={tab}
            choose={chooseTab}
          />
          <Tasks w={w} tasks={tasksOf(tab, w, outlook)} />
        </section>
      )}
      {page === "interactions" && (
        <section className="panel">
          <Interactions items={outlook.interactions} />
        </section>
      )}
      {(page === "companies" || page === "people") && (
        <section className="panel">
          <Tabs
            options={["Open", "Archived"]}
            chosen={tab}
            choose={chooseTab}
          />
          {itemsOf(w)
            .filter(
              ({ kind, record }: { kind: string; record: Draft }) =>
                kind === page && !!record.archived === (tab === "Archived"),
            )
            .map((item) => (
              <RecordLink key={item.record.id} w={w} item={item} />
            ))}
          {!w[page].length && (
            <div className="empty">Use New to add a {singular[page]}.</div>
          )}
        </section>
      )}
      {page === "deals" && (
        <>
          <Tabs
            options={["Sales", "Investment", "Fundraising"]}
            chosen={pipeline}
            choose={(chosen) =>
              tell({ is: "choose pipeline", pipeline: chosen })
            }
          />
          <Board
            workspace={w}
            deals={w.deals.filter((deal) => !deal.archived)}
            pipeline={pipeline}
            onOpen={(record) =>
              tell({ is: "open", item: { kind: "deals", record } })
            }
          />
        </>
      )}
    </>
  );
}

/** What can be done on a page, beside its title. */
function Extra({ page, w }: { page: Page; w: Workspace }) {
  const writes = w.me.role === "editor";
  if (page === "Today" && writes)
    return (
      <button
        type="button"
        className="outline"
        onClick={() => tell({ is: "create", kind: "interactions" })}
      >
        <Plus size={16} />
        Log interaction
      </button>
    );
  if (page === "people" && writes)
    return (
      <button
        type="button"
        className="outline"
        onClick={() => tell({ is: "open import" })}
      >
        <Upload size={16} />
        Import CSV
      </button>
    );
  if (page === "Reports")
    return (
      <button
        type="button"
        className="outline"
        onClick={() => download("crm.json", w)}
      >
        <Download size={16} />
        Export JSON
      </button>
    );
  return null;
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

function Found({ w, query }: { w: Workspace; query: string }) {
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
          <RecordLink key={item.record.id} w={w} item={item} />
        ))}
        {!found.length && <div className="empty">No results</div>}
      </section>
    </>
  );
}
