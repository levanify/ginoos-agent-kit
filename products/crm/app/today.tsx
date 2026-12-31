import {
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CheckCheck,
  Clock3,
  Plus,
  Users,
} from "lucide-react";
import type { Pipeline, Row, Workspace } from "../src/model.ts";
import { money } from "../src/views.tsx";
import { Interactions, Tasks } from "./lists.tsx";
import type { Outlook } from "./outlook.ts";
import { RecordLink } from "./record-link.tsx";
import { tell } from "./store.ts";
import { Tabs } from "./tabs.tsx";

/** One sum for each currency, because they do not add up. */
function totals(deals: Row<"deals">[]) {
  const sums = new Map<string, number>();
  for (const { currency = "USD", amount = 0 } of deals)
    sums.set(currency, (sums.get(currency) ?? 0) + amount);
  return (
    [...sums].map(([currency, sum]) => money(sum, currency)).join(" · ") || "—"
  );
}

interface Overview {
  readonly w: Workspace;
  readonly outlook: Outlook;
}
function Stats({ w, outlook: { due, deals } }: Overview) {
  const stats = [
    {
      page: "tasks",
      name: "Due & overdue",
      count: due.length,
      Icon: Clock3,
      color: "rose",
    },
    {
      page: "deals",
      name: "Active deals",
      count: deals.length,
      Icon: BriefcaseBusiness,
      color: "mint",
    },
    {
      page: "people",
      name: "People",
      count: w.people.filter((person) => !person.archived).length,
      Icon: Users,
      color: "violet",
    },
  ] as const;
  return (
    <div className="stats panel">
      {stats.map(({ page, name, count, Icon, color }) => (
        <button
          type="button"
          key={name}
          onClick={() =>
            tell({ is: "visit", page, tab: page === "tasks" ? "Due" : "Open" })
          }
        >
          <span className={`statIcon ${color}`}>
            <Icon size={21} />
          </span>
          <span>
            <small>{name}</small>
            <strong>{count}</strong>
          </span>
          <ArrowUpRight size={16} />
        </button>
      ))}
    </div>
  );
}

const splits = [
  "Sales",
  "Investment",
  "Fundraising",
] as const satisfies Pipeline[];
function Value({ deals }: { deals: Row<"deals">[] }) {
  const sameCurrency = new Set(deals.map((deal) => deal.currency)).size <= 1;
  const of = (pipeline: Pipeline) =>
    deals.filter((deal) => deal.pipeline === pipeline);
  return (
    <section className="panel overview">
      <div className="heading">
        <h2>Pipeline value</h2>
        <button
          type="button"
          aria-label="Open pipeline"
          onClick={() => tell({ is: "open pipeline" })}
        >
          <ArrowUpRight size={18} />
        </button>
      </div>
      <strong>{totals(deals)}</strong>
      {sameCurrency && (
        <div className="bar">
          {splits.map((pipeline, i) => (
            <i
              key={pipeline}
              className={`color${i}`}
              style={{
                flex: of(pipeline).reduce(
                  (sum, deal) => sum + (deal.amount ?? 0),
                  0,
                ),
              }}
            />
          ))}
        </div>
      )}
      {splits.map((pipeline, i) => (
        <button
          type="button"
          key={pipeline}
          onClick={() => tell({ is: "open pipeline", pipeline })}
        >
          <i className={`color${i}`} />
          {pipeline}
          <small>{of(pipeline).length}</small>
          <b>{totals(of(pipeline))}</b>
        </button>
      ))}
    </section>
  );
}

const chooseTab = (tab: string) => tell({ is: "choose tab", tab });
export function Today({ w, outlook, tab }: Overview & { tab: string }) {
  const { tasks, due, deals, interactions } = outlook;
  const shown =
    tab === "Due"
      ? due
      : tab === "Upcoming"
        ? tasks.filter((task) => !due.includes(task))
        : tasks.slice(0, 8);
  return (
    <>
      <Stats w={w} outlook={outlook} />
      <div className="grid">
        <section className="panel">
          <div className="heading">
            <h2>My follow-ups</h2>
            <button
              type="button"
              className="text"
              onClick={() => tell({ is: "visit", page: "tasks" })}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>
          <Tabs
            options={["Open", "Due", "Upcoming"]}
            chosen={tab}
            choose={chooseTab}
          />
          <Tasks w={w} tasks={shown} />
          {w.me.role === "editor" && (
            <button
              type="button"
              className="add"
              onClick={() => tell({ is: "create", kind: "tasks" })}
            >
              <Plus size={16} />
              Add follow-up
            </button>
          )}
        </section>
        <div className="stack">
          <Value deals={deals} />
          <section className="panel">
            <div className="heading">
              <h2>Recent interactions</h2>
              <button
                type="button"
                aria-label="All interactions"
                onClick={() => tell({ is: "visit", page: "interactions" })}
              >
                <ArrowRight size={17} />
              </button>
            </div>
            <Interactions items={interactions.slice(0, 4)} />
          </section>
        </div>
      </div>
    </>
  );
}

export function Reports({ w, outlook }: Overview) {
  const { withoutNextStep, deals } = outlook;
  return (
    <>
      <Stats w={w} outlook={outlook} />
      <div className="grid">
        <section className="panel">
          <h2>Deals without a next step ({withoutNextStep.length})</h2>
          {withoutNextStep.map((record) => (
            <RecordLink
              key={record.id}
              w={w}
              item={{ kind: "deals", record }}
            />
          ))}
          {!withoutNextStep.length && (
            <div className="empty">
              <CheckCheck /> All active deals covered
            </div>
          )}
        </section>
        <Value deals={deals} />
      </div>
    </>
  );
}
