import type { Delegation } from "./access.js";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  schemas,
  kinds,
  templates,
  type Kind,
  type Member,
  type Workspace,
  type Preview,
} from "./schema.js";
import { CrmError } from "./client.js";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
function fail(status: number, message: string): never {
  throw new CrmError(status, message);
}
type Stored = {
  id: string;
  version: number;
  createdBy: string;
  [key: string]: any;
};
type Catalog = Map<string, { kind: Kind; record: Stored }>;
export const dbPath = () => process.env.CRM_DB ?? "data/crm.sqlite";
export class Store {
  db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:")
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`
 PRAGMA busy_timeout=5000;
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY,name TEXT,role TEXT,token TEXT UNIQUE);
 CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,kind TEXT,body TEXT);
 CREATE TABLE IF NOT EXISTS history(id TEXT,version INTEGER,actor TEXT,via TEXT,at TEXT,body TEXT,PRIMARY KEY(id,version));
 CREATE TABLE IF NOT EXISTS receipts(actor TEXT,key TEXT,digest TEXT,result TEXT,PRIMARY KEY(actor,key));
 CREATE TABLE IF NOT EXISTS kit_workspace(singleton INTEGER PRIMARY KEY CHECK(singleton=1),issuer TEXT,project TEXT,organization TEXT);
 CREATE TABLE IF NOT EXISTS kit_people(person TEXT PRIMARY KEY,member TEXT UNIQUE);
 CREATE TABLE IF NOT EXISTS kit_events(id INTEGER PRIMARY KEY,actor TEXT,connection TEXT,action TEXT,at TEXT,trace TEXT);
 PRAGMA user_version=1;`);
  }
  add(
    name: string,
    role: Member["role"] = "editor",
    token = randomBytes(32).toString("hex"),
  ) {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO members VALUES(?,?,?,?)")
      .run(
        id,
        z.string().trim().min(1).max(100).parse(name),
        z.enum(["editor", "viewer"]).parse(role),
        hash(z.string().min(20).parse(token)),
      );
    return { id, token };
  }
  auth(token: string | Delegation) {
    if (typeof token !== "string") {
      const member = this.db
        .prepare(
          `SELECT id,name,role FROM members
       JOIN kit_people ON member=id CROSS JOIN kit_workspace
       WHERE person=? AND token IS NOT NULL AND issuer=? AND project=? AND organization=?`,
        )
        .get(token.person, token.issuer, token.project, token.organization) as
        Member | undefined;
      if (!member) fail(403, "CRM unavailable");
      if (!token.write) member.role = "viewer";
      return member;
    }
    const m = this.db
      .prepare("SELECT id,name,role FROM members WHERE token=?")
      .get(hash(token)) as Member | undefined;
    if (!m) fail(401, "A valid CRM token is required");
    return m;
  }
  catalog(): Catalog {
    return new Map(
      this.db
        .prepare("SELECT * FROM records ORDER BY rowid DESC")
        .all()
        .map((r) => [
          String(r.id),
          { kind: r.kind as Kind, record: JSON.parse(String(r.body)) },
        ]),
    );
  }
  run(
    token: string | Delegation,
    method: string,
    url: string,
    data?: unknown,
    key?: string,
    via = "api",
  ) {
    const write = method !== "GET";
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const me = this.auth(token);
      if (write && me.role !== "editor") fail(403, "Viewer access only");
      const digest = hash(JSON.stringify([method, url, data]));
      if (write && key) {
        z.string().min(1).max(160).parse(key);
        const old = this.db
          .prepare("SELECT digest,result FROM receipts WHERE actor=? AND key=?")
          .get(me.id, key);
        if (old) {
          if (old.result === null)
            fail(409, "Receipt withdrawn after a privacy change.");
          if (old.digest !== digest)
            fail(409, "Idempotency key already used for a different request");
          this.db.exec("COMMIT");
          return JSON.parse(String(old.result));
        }
      }
      const result = this.execute(me, method, url, data, via);
      if (write && typeof token !== "string")
        this.db
          .prepare(
            "INSERT INTO kit_events(actor,connection,action,at,trace) VALUES(?,?,?,?,?)",
          )
          .run(
            me.id,
            token.connection,
            method + " " + url.split("/")[1],
            new Date().toISOString(),
            token.trace ?? null,
          );
      if (write && key)
        this.db
          .prepare("INSERT INTO receipts VALUES(?,?,?,?)")
          .run(me.id, key, digest, JSON.stringify(result));
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  private execute(
    me: Member,
    method: string,
    url: string,
    data: unknown,
    via: string,
  ) {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    const [resource, id, sub, ...extra] = pathname.slice(1).split("/");
    if (extra.length) fail(404, "Unknown endpoint");
    const catalog = this.catalog();
    const members = this.db
      .prepare("SELECT id,name,role FROM members")
      .all() as Member[];
    // Visibility cannot be broadened by attaching a restricted item to a public contact.
    function visible(r: Stored, actor: string): boolean {
      if (r.private && r.createdBy !== actor) return false;
      if (r.team && r.createdBy !== actor && !r.team.includes(actor))
        return false;
      return (r.dealIds ?? []).every((d: string) =>
        visible(catalog.get(d)!.record, actor),
      );
    }
    function lookup(kind: Kind, id: string) {
      const entry = catalog.get(id);
      if (!entry || entry.kind !== kind || !visible(entry.record, me.id))
        fail(404, "Record not found");
      return entry.record;
    }
    const rows = (kind: Kind) =>
      Array.from(catalog.values())
        .filter((r) => r.kind === kind && visible(r.record, me.id))
        .map((r) => r.record);
    function member(id: string) {
      if (!members.some((m) => m.id === id)) fail(400, "Unknown member");
    }
    const save = (kind: Kind, input: unknown, previous?: Stored): Stored => {
      const parsed: Record<string, any> = schemas[kind].parse(input);
      const { followUp, ...fields } = parsed;
      const now = new Date().toISOString();
      const record: Stored = {
        ...fields,
        id: previous?.id ?? randomUUID(),
        createdAt: previous?.createdAt ?? now,
        createdBy: previous?.createdBy ?? me.id,
        updatedAt: now,
        version: (previous?.version ?? 0) + 1,
      };
      if (previous?.followUpId) record.followUpId = previous.followUpId;
      if (kind !== "interactions") {
        record.ownerId ??= me.id;
        member(record.ownerId);
      }
      if (record.companyId) lookup("companies", record.companyId);
      for (const p of record.personIds ?? []) lookup("people", p);
      // Freeze the workplace when logging an interaction. Explicit company links win for backfills.
      if (kind === "interactions" && !previous && !record.companyIds?.length) {
        record.companyIds = [
          ...new Set(
            (record.personIds ?? [])
              .map((p: string) => lookup("people", p).companyId)
              .filter(Boolean),
          ),
        ];
      }
      for (const c of record.companyIds ?? []) lookup("companies", c);
      for (const d of record.dealIds ?? []) lookup("deals", d);
      if (kind === "deals") {
        for (const p of record.roles ?? []) lookup("people", p.personId);
        for (const m of record.team ?? []) member(m);
        if (
          !templates[record.pipeline as keyof typeof templates].includes(
            record.stage,
          )
        )
          fail(400, "Invalid stage for this pipeline");
        if (
          ["Passed", "Lost", "Declined"].includes(record.stage) &&
          !record.reason?.trim()
        )
          fail(400, "Provide a pass or loss reason");
        record.currency ??= "USD";
      }
      if (kind === "tasks") {
        record.status ??= "Open";
        record.timeZone ??= "UTC";
        if (record.interactionId) {
          const source = lookup("interactions", record.interactionId);
          record.personIds ??= source.personIds;
          record.companyIds ??= source.companyIds;
          // A task may be more restrictive than its source. Never discard
          // the caller's restrictions when inheriting the source's links.
          // Existing links and privacy are immutable (checked below).
          if (!previous) {
            if (source.dealIds) {
              record.dealIds = [
                ...new Set([...source.dealIds, ...(record.dealIds ?? [])]),
              ];
              if (record.dealIds.length > 100)
                fail(400, "Too many linked deals");
            }
            if (source.private) record.private = true;
          }
        }
      }
      if (previous) {
        for (const k of [
          "team",
          "private",
          "dealIds",
          "interactionId",
          "pipeline",
        ]) {
          if (JSON.stringify(previous[k]) !== JSON.stringify(record[k]))
            fail(400, "Cannot change " + k + " on an existing record");
        }
      }
      if (record.ownerId && !visible(record, record.ownerId))
        fail(400, "Owner cannot access this record");
      catalog.set(record.id, { kind, record });
      if (followUp) {
        const child = save("tasks", {
          ...followUp,
          personIds: record.personIds,
          companyIds: record.companyIds,
          interactionId: record.id,
        });
        record.followUpId = child.id;
      }
      const body = JSON.stringify(record);
      this.db
        .prepare("INSERT OR REPLACE INTO records VALUES(?,?,?)")
        .run(record.id, kind, body);
      this.db
        .prepare("INSERT INTO history VALUES(?,?,?,?,?,?)")
        .run(record.id, record.version, me.id, via, now, body);
      return record;
    };
    if (resource === "workspace" && !id && method === "GET") {
      return {
        me,
        members,
        pipelines: templates,
        ...Object.fromEntries(kinds.map((k) => [k, rows(k)])),
      } as Workspace;
    }
    if (resource === "import" && !id && method === "POST") {
      const { csv, commit } = z
        .strictObject({ csv: z.string().max(500000), commit: z.boolean() })
        .parse(data);
      let lines: string[][];
      try {
        lines = parse(csv, { trim: true, skip_empty_lines: true, bom: true });
      } catch {
        fail(400, "Malformed CSV");
      }
      const header = lines.shift();
      if (
        header?.length !== 3 ||
        header.join(",") !== "name,email,company" ||
        lines.length > 1000
      )
        fail(400, "Expected name,email,company and up to 1000 rows");
      const result: Preview = { rows: [], added: 0 };
      const emails = new Set(rows("people").map((r) => r.email?.toLowerCase()));
      const companies = rows("companies");
      for (const [name, email, company] of lines) {
        const matches = companies.filter(
          (c) => c.name.toLowerCase() === company.toLowerCase(),
        );
        const status =
          !schemas.people.safeParse({ name, email }).success ||
          company.length > 240
            ? "Invalid"
            : emails.has(email.toLowerCase())
              ? "Duplicate"
              : matches.length > 1
                ? "Ambiguous"
                : "New";
        result.rows.push({ name, email, company, result: status });
        if (status !== "New") continue;
        emails.add(email.toLowerCase());
        if (commit) {
          let org = matches[0];
          if (company && !org) {
            org = save("companies", { name: company });
            companies.push(org);
          }
          save("people", { name, email, companyId: org?.id });
          result.added++;
        }
      }
      return result;
    }
    const kind = z.enum(kinds).parse(resource);
    if (method === "GET") {
      if (id) {
        const record = lookup(kind, id);
        if (!sub) return record;
        if (sub === "context") {
          const related = (item: Stored) =>
            [
              item.companyId,
              item.interactionId,
              ...(item.personIds ?? []),
              ...(item.companyIds ?? []),
              ...(item.dealIds ?? []),
              ...(item.roles ?? []).map(
                (r: { personId: string }) => r.personId,
              ),
            ].includes(id);
          return {
            record,
            company: record.companyId
              ? lookup("companies", record.companyId)
              : null,
            deals: rows("deals").filter(related),
            tasks: rows("tasks")
              .filter((t) => related(t) && t.status !== "Done")
              .sort((a, b) => a.due.localeCompare(b.due)),
            interactions: rows("interactions")
              .filter(related)
              .sort(
                (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
              )
              .slice(0, 10),
          };
        }
        if (sub === "history")
          return this.db
            .prepare("SELECT * FROM history WHERE id=? ORDER BY version DESC")
            .all(id)
            .map(({ body, ...change }) => ({
              ...change,
              kind,
              record: JSON.parse(String(body)),
            }));
        fail(404, "Unknown endpoint");
      }
      const filter = z
        .strictObject({
          limit: z.coerce.number().int().min(1).max(500).default(100),
          offset: z.coerce.number().int().nonnegative().default(0),
          q: z.string().default(""),
          related: z.uuid().optional(),
          ownerId: z.uuid().optional(),
          status: z.string().optional(),
          dueThrough: z.iso.date().optional(),
        })
        .parse(Object.fromEntries(searchParams));
      const items = rows(kind).filter(
        (r) =>
          (!filter.related ||
            [
              r.companyId,
              r.interactionId,
              ...(r.personIds ?? []),
              ...(r.companyIds ?? []),
              ...(r.dealIds ?? []),
              ...(r.roles ?? []).map((p: any) => p.personId),
            ].includes(filter.related)) &&
          (!filter.ownerId || r.ownerId === filter.ownerId) &&
          (!filter.status || r.status === filter.status) &&
          (!filter.dueThrough || r.due <= filter.dueThrough) &&
          (!filter.q ||
            [
              r.name,
              r.email,
              r.phone,
              r.notes,
              r.domain,
              r.title,
              r.source,
              ...(r.tags ?? []),
            ]
              .join(" ")
              .toLowerCase()
              .includes(filter.q.toLowerCase())),
      );
      return {
        total: items.length,
        items: items.slice(filter.offset, filter.offset + filter.limit),
      };
    }
    if (method === "POST" && !id) return save(kind, data);
    if (method === "PATCH" && id && !sub) {
      const old = lookup(kind, id);
      const { version, changes } = z
        .strictObject({
          version: z.int().positive(),
          changes: z.record(z.string(), z.unknown()),
        })
        .parse(data);
      if (old.version !== version)
        fail(409, "Stale edit. Reload this record before saving.");
      if ("followUp" in changes) fail(400, "Create a linked task instead");
      const {
        id: _,
        createdAt,
        createdBy,
        updatedAt,
        version: v,
        followUpId,
        ...rest
      } = old;
      return save(kind, { ...rest, ...changes }, old);
    }
    fail(405, "Unsupported operation");
  }
}
