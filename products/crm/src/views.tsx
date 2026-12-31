import { closed, type Row, type Workspace } from "./model.ts";
import { day, openTasks } from "./today.ts";
import {
  Mail,
  Phone,
  Users,
  FileText,
  Handshake,
  Check,
  ArrowUpRight,
} from "lucide-react";
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
export function Avatar({ name }: { name: string }) {
  const color = ["#f5e5d7", "#e4e3fc", "#d5eee8", "#f6dfdf", "#dceaf9"][
    name.charCodeAt(0) % 5
  ];
  return (
    <span className="avatar" style={{ background: color }}>
      {initials(name)}
    </span>
  );
}
export function shortDate(d: string) {
  return new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}
export function money(amount: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount / 100);
}
export function Queue({
  workspace: w,
  tasks,
  onOpen,
  onToggle,
}: {
  workspace: Workspace;
  tasks: Row<"tasks">[];
  onOpen: (t: Row<"tasks">) => void;
  onToggle: (t: Row<"tasks">) => void;
}) {
  return (
    <div>
      {tasks.map((t) => {
        const person = w.people.find((p) => t.personIds?.includes(p.id)),
          company = w.companies.find(
            (c) => c.id === (t.companyIds?.[0] ?? person?.companyId),
          );
        const today = day(0, t.timeZone);
        return (
          <div className="item" key={t.id}>
            <button
              type="button"
              disabled={w.me.role === "viewer"}
              className={`tick ${t.status === "Done" ? "done" : ""}`}
              aria-label={
                (t.status === "Done" ? "Reopen " : "Complete ") + t.name
              }
              onClick={() => onToggle(t)}
            >
              <Check size={13} />
            </button>
            <button type="button" className="fill" onClick={() => onOpen(t)}>
              <b>{t.name}</b>
              <small>
                {[
                  person?.name,
                  company?.name,
                  t.status === "Waiting" ? "Waiting" : null,
                  t.snoozeUntil && t.snoozeUntil > today
                    ? `Snoozed to ${shortDate(t.snoozeUntil)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") ||
                  w.members.find((m) => m.id === t.ownerId)?.name}
              </small>
            </button>
            <span
              className={
                "badge " +
                (t.status === "Done"
                  ? ""
                  : t.due < today
                    ? "red"
                    : t.due === today
                      ? "green"
                      : "")
              }
            >
              {t.status === "Done"
                ? "Done"
                : t.due === today
                  ? "Today"
                  : t.due === day(1, t.timeZone)
                    ? "Tomorrow"
                    : shortDate(t.due)}
            </span>
          </div>
        );
      })}
      {!tasks.length && <div className="empty">No follow-ups here.</div>}
    </div>
  );
}
export function Timeline({
  items,
  onOpen,
}: {
  items: Row<"interactions">[];
  onOpen: (r: Row<"interactions">) => void;
}) {
  return (
    <div>
      {items.map((a) => {
        const Icon = {
          Call: Phone,
          Meeting: Users,
          Note: FileText,
          Introduction: Handshake,
          Email: Mail,
        }[a.channel];
        return (
          <button
            type="button"
            key={a.id}
            className="item activity"
            onClick={() => onOpen(a)}
          >
            <span className={`glyph ${a.channel}`}>
              <Icon size={16} />
            </span>
            <span className="fill">
              <b>{a.name}</b>
              <small>
                {shortDate(new Date(a.occurredAt).toLocaleDateString("sv-SE"))}{" "}
                ·{" "}
                {new Date(a.occurredAt).toLocaleTimeString("en-US", {
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </small>
            </span>
            <ArrowUpRight size={15} />
          </button>
        );
      })}
      {!items.length && <div className="empty">No interactions yet.</div>}
    </div>
  );
}
export function Board({
  workspace: w,
  deals,
  pipeline,
  onOpen,
}: {
  workspace: Workspace;
  deals: Row<"deals">[];
  pipeline: keyof Workspace["pipelines"];
  onOpen: (r: Row<"deals">) => void;
}) {
  const active = openTasks(w.tasks);
  return (
    <div className="board">
      {w.pipelines[pipeline].map((stage) => {
        const group = deals.filter(
          (d) => d.pipeline === pipeline && d.stage === stage,
        );
        return (
          <section key={stage}>
            <h3>
              {stage} <small>{group.length}</small>
            </h3>
            {group.map((d) => (
              <button
                type="button"
                className="panel card"
                key={d.id}
                onClick={() => onOpen(d)}
              >
                <small>
                  {w.companies.find((c) => c.id === d.companyId)?.name}
                </small>
                <b>{d.name}</b>
                <strong>{money(d.amount ?? 0, d.currency)}</strong>
                <small>
                  {closed.includes(stage)
                    ? stage
                    : (active.find((t) => t.dealIds?.includes(d.id))?.name ??
                      "No next step")}
                </small>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
