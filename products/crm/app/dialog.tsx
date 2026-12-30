import { useState } from "react";
import type { Change, Kind, Row, Workspace } from "../src/client.ts";
import { keysOfForm, store } from "./api.ts";
import { Detail } from "./detail.tsx";
import { CompanyForm } from "./forms/company.tsx";
import { DealForm } from "./forms/deal.tsx";
import { InteractionForm } from "./forms/interaction.tsx";
import { PersonForm } from "./forms/person.tsx";
import { TaskForm } from "./forms/task.tsx";
import { type Editing, type Item, itemsOf, singular } from "./names.ts";

/** What the dialog shows about one record. */
export type Focus =
  | { mode: "view"; item: Item }
  | { mode: "history"; item: Item; changes: Change[] }
  | { mode: "edit"; editing: Editing };

export function Dialog({
  w,
  focus,
  error,
  busy,
  show,
  save,
  audit,
}: {
  w: Workspace;
  focus: Focus;
  error: string;
  busy: boolean;
  show: (focus: Focus) => void;
  save: (work: () => Promise<unknown>) => void;
  audit: (item: Item) => void;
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
          onClick={() => show({ mode: "view", item: latest })}
        >
          New revision · reload record
        </button>
      )}
      {focus.mode === "edit" && (
        <Editor w={w} editing={focus.editing} busy={busy} save={save} />
      )}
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
      {focus.mode === "view" && (
        <Detail
          w={w}
          item={focus.item}
          edit={(editing) => show({ mode: "edit", editing })}
          open={(item) => show({ mode: "view", item })}
          audit={() => audit(focus.item)}
        />
      )}
    </>
  );
}

function Editor({
  w,
  editing,
  busy,
  save,
}: {
  w: Workspace;
  editing: Editing;
  busy: boolean;
  save: (work: () => Promise<unknown>) => void;
}) {
  const shared = { w, busy };
  const [keyOf] = useState(keysOfForm);
  const submit =
    <K extends Kind>(kind: K, record?: Row<K>) =>
    (data: unknown) =>
      save(() => store(kind, record, data, keyOf(data)));
  switch (editing.kind) {
    case "companies":
      return (
        <CompanyForm
          {...shared}
          {...editing}
          submit={submit(editing.kind, editing.record)}
        />
      );
    case "people":
      return (
        <PersonForm
          {...shared}
          {...editing}
          submit={submit(editing.kind, editing.record)}
        />
      );
    case "deals":
      return (
        <DealForm
          {...shared}
          {...editing}
          submit={submit(editing.kind, editing.record)}
        />
      );
    case "interactions":
      return (
        <InteractionForm
          {...shared}
          {...editing}
          submit={submit(editing.kind, editing.record)}
        />
      );
    case "tasks":
      return (
        <TaskForm
          {...shared}
          {...editing}
          submit={submit(editing.kind, editing.record)}
        />
      );
  }
}
