import { ArrowUpRight } from "lucide-react";
import type { Workspace } from "../src/model.ts";
import { Avatar } from "../src/views.tsx";
import type { Draft, Item } from "./names.ts";
import { tell } from "./store.ts";

export function RecordLink({ w, item }: { w: Workspace; item: Item }) {
  const { name } = item.record;
  const r: Draft = item.record;
  return (
    <button
      type="button"
      className="item"
      onClick={() => tell({ is: "open", item })}
    >
      <Avatar name={name} />
      <span className="fill">
        <b>{name}</b>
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
}
