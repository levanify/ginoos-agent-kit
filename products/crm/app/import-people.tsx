import type { Dialog } from "./model.ts";
import { tell } from "./store.ts";

export function ImportPeople({
  dialog: { file, why },
  ended,
  busy,
  error,
}: {
  dialog: Extract<Dialog, { mode: "import" }>;
  /** The session is over, so what the rows say about CRM is hidden. */
  ended: boolean;
  busy: boolean;
  /** Why the import itself failed. */
  error: string;
}) {
  return (
    <>
      <h2>Import people</h2>
      <p>CSV header: name,email,company</p>
      <input
        type="file"
        accept=".csv"
        aria-label="CSV file"
        onChange={(event) =>
          tell({ is: "choose file", file: event.target.files?.[0] })
        }
      />
      {(why || error) && <p role="alert">{why || error}</p>}
      {file && !ended && (
        <>
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={() => tell({ is: "import", key: crypto.randomUUID() })}
          >
            Import{" "}
            {file.preview.rows.filter((row) => row.result === "New").length} new
            people
          </button>
          {file.preview.rows.map((row) => (
            <p key={`${row.name} ${row.email} ${row.result}`}>
              {row.name} · {row.email} · {row.result}
            </p>
          ))}
        </>
      )}
    </>
  );
}
