import {
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CheckCheck,
  Clock3,
  Plus,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  closed,
  day,
  openTasks,
  type Pipeline,
  type Row,
  type Workspace,
} from "../src/client.ts";
import { money } from "../src/views.tsx";
import type { Item, Page } from "./names.ts";
import { RecordLink } from "./record-link.tsx";
import { Tabs } from "./tabs.tsx";

/** The numbers that the start page, the reports and the menu agree on. */
export function outlook(w: Workspace) {
  const tasks = openTasks(w.tasks.filter((task) => task.ownerId === w.me.id));
  const deals = w.deals.filter(
    (deal) => !deal.archived && !closed.includes(deal.stage),
  );
  return {
    tasks,
    due: tasks.filter((task) => task.due <= day(0, task.timeZone)),
    deals,
    withoutNextStep: deals.filter(
      (deal) =>
        !w.tasks.some(
          (task) => task.status !== "Done" && task.dealIds?.includes(deal.id),
        ),
    ),
    interactions: [...w.interactions].sort(
      (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
    ),
  };
}
export type Outlook = ReturnType<typeof outlook>;

/** One sum for each currency, because they do not add up. */
function totals(deals: Row<"deals">[]) {
  const sums = new Map<string, number>();
  for (const { currency = "USD", amount = 0 } of deals)
    sums.set(currency, (sums.get(currency) ?? 0) + amount);
  return (
    [...sums].map(([currency, sum]) => money(sum, currency)).join(" · ") || "—"
  );
}

function Stats({
  w,
  outlook: { due, deals },
  visit,
}: {
  w: Workspace;
  outlook: Outlook;
  visit: (page: Page, tab?: string) => void;
}) {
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
          onClick={() => visit(page, page === "tasks" ? "Due" : undefined)}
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
function Value({
  deals,
  openPipeline,
}: {
  deals: Row<"deals">[];
  openPipeline: (pipeline?: Pipeline) => void;
}) {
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
          onClick={() => openPipeline()}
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
          onClick={() => openPipeline(pipeline)}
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

interface Overview {
  w: Workspace;
  outlook: Outlook;
  visit: (page: Page, tab?: string) => void;
  openPipeline: (pipeline?: Pipeline) => void;
}
export function Today({
  tab,
  select,
  addTask,
  queue,
  timeline,
  ...overview
}: Overview & {
  tab: string;
  select: (tab: string) => void;
  /** Not there for somebody who only views. */
  addTask: (() => void) | undefined;
  queue: (tasks: Row<"tasks">[]) => ReactNode;
  timeline: (interactions: Row<"interactions">[]) => ReactNode;
}) {
  const { visit, openPipeline } = overview;
  const { tasks, due, deals, interactions } = overview.outlook;
  const shown =
    tab === "Due"
      ? due
      : tab === "Upcoming"
        ? tasks.filter((task) => !due.includes(task))
        : tasks.slice(0, 8);
  return (
    <>
      <Stats {...overview} />
      <div className="grid">
        <section className="panel">
          <div className="heading">
            <h2>My follow-ups</h2>
            <button
              type="button"
              className="text"
              onClick={() => visit("tasks")}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>
          <Tabs
            options={["Open", "Due", "Upcoming"]}
            chosen={tab}
            choose={select}
          />
          {queue(shown)}
          {addTask && (
            <button type="button" className="add" onClick={addTask}>
              <Plus size={16} />
              Add follow-up
            </button>
          )}
        </section>
        <div className="stack">
          <Value deals={deals} openPipeline={openPipeline} />
          <section className="panel">
            <div className="heading">
              <h2>Recent interactions</h2>
              <button
                type="button"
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
  );
}

export function Reports({
  open,
  ...overview
}: Overview & { open: (item: Item) => void }) {
  const { withoutNextStep, deals } = overview.outlook;
  return (
    <>
      <Stats {...overview} />
      <div className="grid">
        <section className="panel">
          <h2>Deals without a next step ({withoutNextStep.length})</h2>
          {withoutNextStep.map((record) => (
            <RecordLink
              key={record.id}
              w={overview.w}
              item={{ kind: "deals", record }}
              open={open}
            />
          ))}
          {!withoutNextStep.length && (
            <div className="empty">
              <CheckCheck /> All active deals covered
            </div>
          )}
        </section>
        <Value deals={deals} openPipeline={overview.openPipeline} />
      </div>
    </>
  );
}
