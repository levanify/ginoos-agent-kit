import type { Workspace } from "../src/model.ts";
import { Detail } from "./detail.tsx";
import { CompanyForm } from "./forms/company.tsx";
import { DealForm } from "./forms/deal.tsx";
import { InteractionForm } from "./forms/interaction.tsx";
import { PersonForm } from "./forms/person.tsx";
import { TaskForm } from "./forms/task.tsx";
import { type Editing, itemsOf, singular } from "./names.ts";
import type { Choices, Dialog as Shown } from "./model.ts";
import { tell } from "./store.ts";

export function Dialog({
  w,
  dialog: focus,
  error,
  busy,
}: {
  w: Workspace;
  dialog: Exclude<Shown, { mode: "import" }>;
  error: string;
  busy: boolean;
}) {
  const record =
    focus.mode === "edit" ? focus.editing.record : focus.item.record;
  const latest =
    record && itemsOf(w).find((item) => item.record.id === record.id);
  return (
    <>
      <h2>
        {focus.mode === "edit"
          ? `${record ? "Edit" : "New"} ${singular[focus.editing.kind]}`
          : focus.item.record.name}
      </h2>
      {error && <p role="alert">{error}</p>}
      {latest && latest.record.version !== record.version && (
        <button
          type="button"
          className="outline"
          onClick={() => tell({ is: "open", item: latest })}
        >
          New revision · reload record
        </button>
      )}
      {focus.mode === "edit" && <Editor w={w} busy={busy} {...focus} />}
      {focus.mode === "history" &&
        focus.changes.map((change) => (
          <details key={change.version}>
            <summary>
              v{change.version} ·{" "}
              {w.members.find((member) => member.id === change.actor)?.name ??
                change.actor}{" "}
              · {change.via} · {new Date(change.at).toLocaleString()}
            </summary>
            <pre>{JSON.stringify(change.record, null, 2)}</pre>
          </details>
        ))}
      {focus.mode === "view" && <Detail w={w} item={focus.item} />}
    </>
  );
}

function Editor({
  w,
  editing,
  choices,
  busy,
}: {
  w: Workspace;
  editing: Editing;
  choices: Choices;
  busy: boolean;
}) {
  const shared = { w, busy, choices };
  switch (editing.kind) {
    case "companies":
      return <CompanyForm {...shared} {...editing} />;
    case "people":
      return <PersonForm {...shared} {...editing} />;
    case "deals":
      return <DealForm {...shared} {...editing} />;
    case "interactions":
      return <InteractionForm {...shared} {...editing} />;
    case "tasks":
      return <TaskForm {...shared} {...editing} />;
  }
}
