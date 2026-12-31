/** Takes over the SQLite file that an earlier version of a product kept its data in. */
import { open as openFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backup, DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { type Connection, type Row, type Value, withoutZero } from "./driver.ts";

type Old = Record<string, SQLOutputValue>;
export interface SqliteSource {
  /** Brings a copy of the file to the last version that used SQLite. Keep those steps here. */
  upgrade?: (db: DatabaseSync) => void;
  /** Every table that is taken over, after the ones it refers to. Its columns have the same names in Postgres. */
  tables: readonly string[];
  /** For a row that changes on the way. Undefined leaves it out. */
  convert?: Record<string, (row: Old) => Old | undefined>;
  /** Tables of the old file that are meant to be left behind. Any other one that is not named stops the move. */
  leave?: readonly string[];
}
export interface Moved {
  rows: number;
  /** How often the character 0, which Postgres refuses, was replaced. */
  replaced: number;
}

export async function isSqlite(path: string): Promise<boolean> {
  const file = await openFile(path).catch(() => undefined);
  if (!file) return false;
  try {
    const start = Buffer.alloc(16);
    await file.read(start, 0, 16, 0);
    return start.toString("latin1") === "SQLite format 3\0";
  } catch {
    return false; // A folder.
  } finally {
    await file.close();
  }
}

/** Postgres takes 65,535 values in one statement. */
const MOST_VALUES = 30_000;
const MOST_BYTES = 8_000_000;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** The file is only read. Every row is compared with what Postgres says it stored, and a difference stops the move. */
export async function moveFrom(
  path: string,
  { upgrade, tables, convert = {}, leave = [] }: SqliteSource,
  to: Pick<Connection, "query">,
): Promise<Moved> {
  if (!(await isSqlite(path))) throw new Error(`There is no SQLite file at ${path}.`);
  const copy = join(tmpdir(), `agent-kit-${crypto.randomUUID()}.sqlite`);
  const original = new DatabaseSync(path, { readOnly: true });
  try {
    await backup(original, copy);
  } finally {
    original.close();
  }
  const from = new DatabaseSync(copy);
  try {
    upgrade?.(from);
    const names = from
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => String(row.name));
    const forgotten = names.filter((name) => !tables.includes(name) && !leave.includes(name));
    if (forgotten.length)
      throw new Error(
        `Nothing says what to do with these tables of ${path}: ${forgotten.join(", ")}`,
      );
    const moved: Moved = { rows: 0, replaced: 0 };
    for (const table of tables) await moveTable(from, table, convert[table], to, moved);
    return moved;
  } finally {
    from.close();
    for (const end of ["", "-wal", "-shm"]) await rm(copy + end, { force: true });
  }
}

async function moveTable(
  from: DatabaseSync,
  table: string,
  convert: ((row: Old) => Old | undefined) | undefined,
  to: Pick<Connection, "query">,
  moved: Moved,
): Promise<void> {
  let batch: Old[] = [];
  let bytes = 0;
  let sent = 0;
  const send = async () => {
    if (batch.length) await insert(table, batch, to);
    sent += batch.length;
    batch = [];
    bytes = 0;
  };
  for (const found of from.prepare(`SELECT * FROM ${quote(table)}`).iterate()) {
    const row = convert ? convert(found as Old) : (found as Old);
    if (!row) continue;
    for (const [column, value] of Object.entries(row)) {
      if (typeof value === "string" && value.includes("\0")) {
        moved.replaced += value.split("\0").length - 1;
        row[column] = withoutZero(value);
      }
      bytes += typeof value === "string" || value instanceof Uint8Array ? value.length : 8;
    }
    batch.push(row);
    if (bytes > MOST_BYTES || (batch.length + 1) * Object.keys(row).length > MOST_VALUES)
      await send();
  }
  await send();
  const { rows } = await to.query(`SELECT count(*) AS rows FROM ${quote(table)}`);
  if (rows[0]?.rows !== sent)
    throw new Error(
      `${table} has ${String(rows[0]?.rows)} rows in Postgres, and ${sent} were moved.`,
    );
  moved.rows += sent;
  await continueNumbers(table, to);
}

async function insert(table: string, batch: Old[], to: Pick<Connection, "query">): Promise<void> {
  const columns = Object.keys(batch[0] ?? {});
  const values: Value[] = [];
  const lines = batch.map(
    (row) => `(${columns.map((column) => `$${values.push(row[column] ?? null)}`).join(",")})`,
  );
  const names = columns.map(quote).join(",");
  const { rows } = await to.query(
    `INSERT INTO ${quote(table)} (${names}) VALUES ${lines.join(",")} RETURNING ${names}`,
    values,
  );
  for (const [index, row] of batch.entries())
    for (const column of columns)
      if (!isSame(row[column] ?? null, rows[index]?.[column]))
        // Without the value, because it is somebody's.
        throw new Error(`${table}.${column} is not the same in Postgres as in the SQLite file.`);
}

function isSame(old: SQLOutputValue, now: unknown): boolean {
  if (old instanceof Uint8Array) return now instanceof Uint8Array && Buffer.compare(old, now) === 0;
  if (typeof now === "boolean") return Number(now) === old;
  return typeof old === "bigint" ? Number(old) === now : old === now;
}

/** New rows get numbers after those that were taken over. */
async function continueNumbers(table: string, to: Pick<Connection, "query">): Promise<void> {
  const { rows } = await to.query(
    "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND is_identity = 'YES'",
    [table],
  );
  for (const { name } of rows as Row[])
    await to.query(
      `SELECT setval(pg_get_serial_sequence($1, $2), max(${quote(String(name))})) FROM ${quote(table)} HAVING count(*) > 0`,
      [quote(table), String(name)],
    );
}
