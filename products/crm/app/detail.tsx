import { History, Pencil } from "lucide-react";
import { kinds, linksOf, type Member, type Workspace } from "../src/client.ts";
import { money } from "../src/views.tsx";
import {
  type Draft,
  type Editing,
  type Item,
  itemsOf,
  labels,
} from "./names.ts";
import { RecordLink } from "./record-link.tsx";

/** Shown as names or links elsewhere, or of no interest to people. */
const HIDDEN = new Set([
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
]);

/** What a new follow-up or interaction starts with when it is made from this record. */
function draftFrom({ kind, record }: Item): Draft {
  switch (kind) {
    case "people":
      return {
        personIds: [record.id],
        companyIds: record.companyId ? [record.companyId] : [],
      };
    case "companies":
      return { companyIds: [record.id] };
    case "deals":
      return { dealIds: [record.id], companyIds: [record.companyId] };
    case "interactions":
      return { ...record, name: "", notes: "", interactionId: record.id };
    case "tasks":
      return { ...record, name: "", notes: "" };
  }
}
function shown(key: string, value: unknown, r: Draft, members: Member[]) {
  if (key === "ownerId")
    return members.find((member) => member.id === value)?.name;
  if (key === "amount") return money(r.amount ?? 0, r.currency);
  if (key === "occurredAt") return new Date(String(value)).toLocaleString();
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function Detail({
  w,
  item,
  edit,
  open,
  audit,
}: {
  w: Workspace;
  item: Item;
  edit: (editing: Editing) => void;
  open: (item: Item) => void;
  audit: () => void;
}) {
  const { record } = item;
  const r: Draft = record;
  const writes = w.me.role === "editor";
  const nameOf = (id: string) =>
    w.members.find((member) => member.id === id)?.name;
  const related = itemsOf(w).filter(
    ({ record: other }: { record: Draft & { id: string } }) =>
      linksOf(other).includes(record.id) || linksOf(r).includes(other.id),
  );
  return (
    <>
      <div className="actions">
        {writes && (
          <button
            type="button"
            className="primary"
            onClick={() => edit({ ...item, draft: record })}
          >
            <Pencil size={15} />
            Edit
          </button>
        )}
        <button type="button" className="outline" onClick={audit}>
          <History size={16} />
          History
        </button>
        {writes && item.kind !== "tasks" && (
          <button
            type="button"
            className="outline"
            onClick={() => edit({ kind: "tasks", draft: draftFrom(item) })}
          >
            + Follow-up
          </button>
        )}
        {writes && (
          <button
            type="button"
            className="outline"
            onClick={() =>
              edit({ kind: "interactions", draft: draftFrom(item) })
            }
          >
            + Log
          </button>
        )}
      </div>
      <dl>
        {Object.entries(record)
          .filter(
            ([key, value]) =>
              !HIDDEN.has(key) && value !== null && value !== "",
          )
          .map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{shown(key, value, r, w.members)}</dd>
            </div>
          ))}
      </dl>
      {r.team && (
        <p>
          Restricted deal · {r.team.map(nameOf).join(", ") || "Creator only"}
        </p>
      )}
      {r.roles?.map(({ role, personId }) => (
        <p key={`${personId} ${role}`}>
          {role} · {w.people.find((person) => person.id === personId)?.name}
        </p>
      ))}
      {kinds.map((kind) => {
        const items = related.filter((other) => other.kind === kind);
        return (
          items.length > 0 && (
            <section key={kind}>
              <h3>{labels[kind]}</h3>
              {items.map((other) => (
                <RecordLink
                  key={other.record.id}
                  w={w}
                  item={other}
                  open={open}
                />
              ))}
            </section>
          )
        );
      })}
      <small>
        Updated {new Date(record.updatedAt).toLocaleString()} · v
        {record.version}
      </small>
    </>
  );
}
