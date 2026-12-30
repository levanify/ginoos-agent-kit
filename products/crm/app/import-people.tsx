import { useState } from "react";
import type { Preview } from "../src/client.ts";
import { api } from "./api.ts";

export function ImportPeople({
  ended,
  busy,
  error: refused,
  commit,
}: {
  /** The session is over, so what the rows say about CRM is hidden. */
  ended: boolean;
  busy: boolean;
  /** Why the import itself failed. */
  error: string;
  commit: (csv: string) => void;
}) {
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  async function read(file: File | undefined) {
    setPreview(undefined);
    setError("");
    if (!file) return;
    try {
      const content = await file.text();
      setCsv(content);
      setPreview(await api.importPeople(content));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <>
      <h2>Import people</h2>
      <p>CSV header: name,email,company</p>
      <input
        type="file"
        accept=".csv"
        aria-label="CSV file"
        onChange={(event) => void read(event.target.files?.[0])}
      />
      {(error || refused) && <p role="alert">{error || refused}</p>}
      {preview && !ended && (
        <>
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={() => commit(csv)}
          >
            Import {preview.rows.filter((row) => row.result === "New").length}{" "}
            new people
          </button>
          {preview.rows.map((row) => (
            <p key={`${row.name} ${row.email} ${row.result}`}>
              {row.name} · {row.email} · {row.result}
            </p>
          ))}
        </>
      )}
    </>
  );
}
