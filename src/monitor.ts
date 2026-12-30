import { DatabaseSync } from "node:sqlite";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Log } from "./server.ts";

const organization = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const credentials = z.record(
  organization,
  z.object({ read: z.string().min(32), tables: z.string().min(32) }),
);
const commit = z.strictObject({
  id: z.uuid(),
  organization,
  product: z.literal("tables"),
  revision: z.int().positive(),
  trace: z.uuid().nullable(),
  via: z.string().regex(/^[a-z_-]{1,30}$/),
  at: z.iso.datetime(),
});

async function read(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return;
  const bytes = new Uint8Array(4096);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) return;
      bytes.set(value, size);
      size += value.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes.slice(0, size)));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Optional, separate from user-facing tool results. The reader key selects exactly one tenant. */
export function monitor(path: string, config: unknown, now = Date.now) {
  const keys = Object.entries(credentials.parse(config));
  const all = keys.flatMap(([, value]) => Object.values(value));
  if (!all.length || new Set(all).size !== all.length)
    throw Error("Use distinct tenant reader and publisher credentials");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS timeline (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, organization TEXT NOT NULL, id TEXT NOT NULL,
 trace TEXT, product TEXT, event TEXT NOT NULL, tool TEXT, outcome TEXT NOT NULL,
 at INTEGER NOT NULL, duration INTEGER, revision INTEGER, UNIQUE(organization,id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS tenant_seq ON timeline(organization,seq);
 CREATE INDEX IF NOT EXISTS tenant_trace ON timeline(organization,trace);
 CREATE INDEX IF NOT EXISTS timeline_age ON timeline(at);`);
  const append = db.prepare(
    "INSERT INTO timeline (organization,id,trace,product,event,tool,outcome,at,duration,revision) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(organization,id) DO NOTHING",
  );
  const log: Log = (entry) => {
    if (!entry.organization) return;
    const { organization, product, event, trace, tool, outcome, ms } = entry;
    append.run(
      organization,
      randomUUID(),
      trace ?? null,
      product ?? null,
      event,
      product === "memory" ? null : (tool ?? null),
      outcome,
      now(),
      ms ?? null,
      null,
    );
  };
  const handle = async (request: Request) => {
    const url = new URL(request.url);
    const writing =
      url.pathname === "/_kit/outcomes" && request.method === "POST";
    if (
      !writing &&
      !(url.pathname === "/_kit/timeline" && request.method === "GET")
    )
      return new Response(null, { status: 404 });
    const actual = Buffer.from(request.headers.get("authorization") ?? "");
    const tenant = keys.find(([, v]) => {
      const expected = Buffer.from("Bearer " + (writing ? v.tables : v.read));
      return (
        actual.length === expected.length && timingSafeEqual(actual, expected)
      );
    })?.[0];
    if (!tenant) return new Response(null, { status: 403 });
    if (writing) {
      const parsed = commit.safeParse(await read(request).catch(() => null));
      if (!parsed.success) return new Response(null, { status: 400 });
      const { organization, id, trace, product, revision } = parsed.data;
      if (organization !== tenant) return new Response(null, { status: 403 });
      append.run(
        tenant,
        id,
        trace,
        product,
        "commit",
        null,
        "ok",
        now(),
        null,
        revision,
      );
      return new Response(null, { status: 204 });
    }
    const cursor = Number(url.searchParams.get("after") ?? 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      return new Response(null, { status: 400 });
    const events = db
      .prepare(
        "SELECT seq,trace,product,event,tool,outcome,at,duration,revision FROM timeline WHERE organization=? AND seq>? ORDER BY seq LIMIT 100",
      )
      .all(tenant, cursor);
    const pending = db
      .prepare(
        `SELECT t.trace,t.tool,t.at FROM timeline t WHERE t.organization=? AND t.product='tables'
     AND t.tool IN ('edit_base','tables_edit_base') AND t.outcome='unconfirmed'
     AND NOT EXISTS(SELECT 1 FROM timeline c WHERE c.organization=t.organization AND c.trace=t.trace AND c.event='commit')
     ORDER BY t.at LIMIT 100`,
      )
      .all(tenant);
    return Response.json(
      { events, pending, next: events.at(-1)?.seq ?? cursor },
      { headers: { "cache-control": "no-store" } },
    );
  };
  const prune = () =>
    db.prepare("DELETE FROM timeline WHERE at<?").run(now() - 30 * 86400000);
  return { handle, log, prune, close: () => db.close() };
}
