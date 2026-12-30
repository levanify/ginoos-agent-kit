import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  ROLES,
  roleFrom,
  type AgentIdentity,
  type Identity,
  type Share,
  type Role,
  type Principal,
} from "@agent-access/client";
import {
  changed,
  video,
  Refusal,
  summary,
  media,
  validateCut,
  duration,
  invalid,
  type Cut,
  type Media,
  type Video,
} from "./engine.ts";

export type Actor = Identity & {
  organization: string | null;
  scopes: AgentIdentity["scopes"];
  trace?: string;
  agent?: AgentIdentity["agent"];
};
const by = (actor: Actor) => actor.person.name + (actor.agent ? " via " + actor.agent.name : "");
const missing = () => new Refusal(404, "not_found", "Video or asset unavailable.");
const denied = () => new Refusal(403, "not_allowed", "This action needs a higher project role.");
export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, organization TEXT, owner TEXT NOT NULL, title TEXT NOT NULL,
 revision INTEGER NOT NULL, updated TEXT NOT NULL, data TEXT NOT NULL, export BLOB) STRICT;
 CREATE INDEX IF NOT EXISTS recent ON projects(updated DESC);
 CREATE TABLE IF NOT EXISTS shares(project TEXT REFERENCES projects(id),principal TEXT,role TEXT NOT NULL,PRIMARY KEY(project,principal)) STRICT;
 CREATE INDEX IF NOT EXISTS permissions ON shares(principal,project);
 CREATE TABLE IF NOT EXISTS versions(project TEXT REFERENCES projects(id),revision INTEGER,author TEXT,updated TEXT,data TEXT,PRIMARY KEY(project,revision)) STRICT;
 CREATE TABLE IF NOT EXISTS assets(project TEXT REFERENCES projects(id),id TEXT PRIMARY KEY,meta TEXT,bytes BLOB) STRICT;
 CREATE INDEX IF NOT EXISTS library ON assets(project);
 CREATE TABLE IF NOT EXISTS notes(project TEXT REFERENCES projects(id),id TEXT PRIMARY KEY,revision INTEGER,at REAL,author TEXT,body TEXT,created TEXT,resolved INTEGER) STRICT;
 CREATE TABLE IF NOT EXISTS receipts(person TEXT,organization TEXT,connection TEXT,action TEXT,intent TEXT,hash TEXT,project TEXT,result TEXT,PRIMARY KEY(person,organization,connection,action,intent)) STRICT;
 CREATE TABLE IF NOT EXISTS jobs(job TEXT PRIMARY KEY,project TEXT,revision INTEGER,status TEXT,lease INTEGER,trace TEXT,updated INTEGER) STRICT;
 CREATE INDEX IF NOT EXISTS job_project ON jobs(project,revision);
 CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,project TEXT,revision INTEGER,kind TEXT,trace TEXT,at INTEGER) STRICT;
 CREATE INDEX IF NOT EXISTS discussion ON notes(project,created);`);
  function transaction<T>(fn: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function event(project: string, revision: number, kind: string, trace?: string) {
    db.prepare("INSERT INTO events VALUES(?,?,?,?,?,?)").run(
      randomUUID(),
      project,
      revision,
      kind,
      trace ?? null,
      Date.now(),
    );
  }
  const scope = (a: Actor, action: string, key: string) => [
    a.person.id,
    a.organization ?? "",
    a.agent?.id ?? "",
    action,
    key,
  ];
  const digest = (input: unknown) => createHash("sha256").update(JSON.stringify(input)).digest("hex");
  function receipt(a: Actor, action: string, key: string | undefined, input: unknown) {
    if (!key) return;
    const row = db
      .prepare(
        "SELECT * FROM receipts WHERE person=? AND organization=? AND connection=? AND action=? AND intent=?",
      )
      .get(...scope(a, action, key));
    if (!row) return;
    access(a, String(row.project), action === "create" ? "editor" : "commenter");
    if (row.hash !== digest(input)) invalid("This operationKey has different input. Check the first result.");
    return String(row.result);
  }
  function remember(
    a: Actor,
    action: string,
    key: string | undefined,
    input: unknown,
    project: string,
    result: string,
    revision: number,
  ) {
    event(project, revision, action, a.trace);
    if (key)
      db.prepare("INSERT INTO receipts VALUES(?,?,?,?,?,?,?,?)").run(
        ...scope(a, action, key),
        digest(input),
        project,
        result,
      );
  }
  function expire(now: number) {
    for (const row of db
      .prepare(
        "UPDATE jobs SET status='failed',updated=? WHERE status='rendering' AND lease<=? RETURNING project,revision,trace",
      )
      .all(now, now))
      event(
        String(row.project),
        Number(row.revision),
        "render.expired",
        row.trace ? String(row.trace) : undefined,
      );
  }
  function shares(id: string) {
    return db.prepare("SELECT principal,role FROM shares WHERE project=?").all(id) as unknown as Share[];
  }
  function access(a: Actor, id: string, min: Role = "viewer") {
    const row = db.prepare("SELECT organization,owner FROM projects WHERE id=?").get(id);
    if (!row) throw missing();
    const organization = row.organization as string | null;
    const role =
      organization === null
        ? a.organization === null && a.person.id === row.owner
          ? "owner"
          : null
        : roleFrom(shares(id), a, { sharePublicly: false });
    if (!role) throw missing();
    if (ROLES.indexOf(role) < ROLES.indexOf(min)) throw denied();
    return { role, organization };
  }
  function read(a: Actor, id: string, min: Role = "viewer") {
    access(a, id, min);
    const row = db.prepare("SELECT data FROM projects WHERE id=?").get(id)!;
    return video.parse(JSON.parse(String(row.data)));
  }
  function assets(a: Actor, id: string) {
    access(a, id);
    return db
      .prepare("SELECT meta FROM assets WHERE project=? ORDER BY rowid")
      .all(id)
      .map((r) => media.parse(JSON.parse(String(r.meta))));
  }
  function version(a: Actor, v: Video) {
    db.prepare("INSERT INTO versions VALUES(?,?,?,?,?)").run(
      v.id,
      v.revision,
      by(a),
      v.updated,
      JSON.stringify(v),
    );
    return v;
  }
  function edit(a: Actor, id: string, rev: number, input: Cut) {
    return transaction(() => {
      access(a, id, "editor");
      const parsed = video.safeParse({ ...input, id, revision: rev + 1, updated: new Date().toISOString() });
      if (!parsed.success) invalid("Check the sequence length and clip settings.");
      const v = parsed.data;
      validateCut(v, assets(a, id));
      const result = db
        .prepare(
          "UPDATE projects SET title=?,revision=?,updated=?,data=?,export=NULL WHERE id=? AND revision=?",
        )
        .run(v.title, v.revision, v.updated, JSON.stringify(v), id, rev);
      if (!result.changes) throw changed();
      return version(a, v);
    });
  }
  return {
    close: () => db.close(),
    access,
    read,
    edit,
    assets,
    shares,
    share(id: string, s: Share) {
      db.prepare("INSERT OR REPLACE INTO shares VALUES(?,?,?)").run(id, s.principal, s.role);
    },
    remove(id: string, p: Principal) {
      db.prepare("DELETE FROM shares WHERE project=? AND principal=?").run(id, p);
    },
    list(a: Actor, search: string) {
      return db
        .prepare(
          `SELECT id,title,revision,updated FROM projects WHERE instr(lower(title),lower(?))>0 AND
    ((organization IS NULL AND owner=? AND ? IS NULL) OR id IN
    (SELECT project FROM shares WHERE principal IN (SELECT value FROM json_each(?))))
    ORDER BY updated DESC,rowid DESC LIMIT 30`,
        )
        .all(search, a.person.id, a.organization, JSON.stringify(a.principals))
        .map((r) => summary.parse(r));
    },
    create(a: Actor, input: Cut, key?: string) {
      validateCut(input, []);
      const v = video.parse({ ...input, id: randomUUID(), revision: 1, updated: new Date().toISOString() });
      const org = a.organization;
      const owner = `member:${org}:${a.person.id}` as Principal;
      if (org !== null && !a.principals.includes(owner)) throw denied();
      return transaction(() => {
        const prior = receipt(a, "create", key, input);
        if (prior)
          return video.parse(
            JSON.parse(
              String(db.prepare("SELECT data FROM versions WHERE project=? AND revision=1").get(prior)?.data),
            ),
          );
        db.prepare("INSERT INTO projects VALUES(?,?,?,?,?,?,?,NULL)").run(
          v.id,
          org,
          a.person.id,
          v.title,
          1,
          v.updated,
          JSON.stringify(v),
        );
        if (org !== null) db.prepare("INSERT INTO shares VALUES(?,?,?)").run(v.id, owner, "owner");
        remember(a, "create", key, input, v.id, v.id, 1);
        return version(a, v);
      });
    },
    history(a: Actor, id: string) {
      access(a, id);
      return db
        .prepare(
          "SELECT revision,author,updated FROM versions WHERE project=? ORDER BY revision DESC LIMIT 100",
        )
        .all(id);
    },
    past(a: Actor, id: string, rev: number) {
      access(a, id);
      const row = db.prepare("SELECT data FROM versions WHERE project=? AND revision=?").get(id, rev);
      if (!row) throw missing();
      return video.parse(JSON.parse(String(row.data)));
    },
    notes(a: Actor, id: string) {
      access(a, id);
      return db
        .prepare(
          "SELECT id,revision,at,author,body,created,resolved FROM notes WHERE project=? ORDER BY created DESC LIMIT 200",
        )
        .all(id);
    },
    comment(a: Actor, id: string, rev: number, at: number, body: string, key?: string) {
      return transaction(() => {
        const request = { id, rev, at, body };
        const prior = receipt(a, "comment", key, request);
        if (prior) {
          const row = db
            .prepare("SELECT id,revision,at,body,author FROM notes WHERE project=? AND id=?")
            .get(id, prior);
          if (!row) throw missing();
          return row;
        }
        const v = read(a, id, "commenter");
        if (v.revision !== rev) throw changed();
        if (at > duration(v) + 0.001) invalid("Place the comment inside the timeline.");
        const note = randomUUID();
        db.prepare("INSERT INTO notes VALUES(?,?,?,?,?,?,?,0)").run(
          id,
          note,
          rev,
          at,
          by(a),
          body,
          new Date().toISOString(),
        );
        remember(a, "comment", key, request, id, note, rev);
        return { id: note, revision: rev, at, body, author: by(a) };
      });
    },
    resolve(a: Actor, id: string, note: string, resolved: boolean) {
      access(a, id, "editor");
      if (
        !db.prepare("UPDATE notes SET resolved=? WHERE project=? AND id=?").run(Number(resolved), id, note)
          .changes
      )
        throw missing();
      return { id: note, resolved };
    },
    add(a: Actor, id: string, meta: Media, bytes: Uint8Array) {
      access(a, id, "editor");
      const total = assets(a, id).reduce((sum, m) => sum + m.bytes, 0);
      if (total + bytes.length > 256 * 1024 * 1024) invalid("Project media limit is 256 MiB.");
      db.prepare("INSERT INTO assets VALUES(?,?,?,?)").run(id, meta.id, JSON.stringify(meta), bytes);
      return meta;
    },
    asset(a: Actor, id: string, asset: string) {
      access(a, id);
      const row = db.prepare("SELECT bytes FROM assets WHERE project=? AND id=?").get(id, asset);
      if (!(row?.bytes instanceof Uint8Array)) throw missing();
      return row.bytes;
    },
    begin(a: Actor, id: string, rev: number, now = Date.now()) {
      return transaction(() => {
        if (read(a, id, "editor").revision !== rev) throw changed();
        expire(now);
        if (db.prepare("SELECT job FROM jobs WHERE status='rendering' LIMIT 1").get())
          throw new Refusal(503, "busy", "Encoder in use. Check render_status.");
        const job = randomUUID();
        db.prepare("INSERT INTO jobs VALUES(?,?,?,'rendering',?,?,?)").run(
          job,
          id,
          rev,
          now + 300_000,
          a.trace ?? null,
          now,
        );
        event(id, rev, "render.started", a.trace);
        return job;
      });
    },
    renew(job: string, now = Date.now()) {
      db.prepare("UPDATE jobs SET lease=? WHERE job=? AND status='rendering' AND lease>?").run(
        now + 300_000,
        job,
        now,
      );
    },
    fail(job: string) {
      transaction(() => {
        const row = db
          .prepare(
            "UPDATE jobs SET status='failed',updated=? WHERE job=? AND status='rendering' RETURNING project,revision,trace",
          )
          .get(Date.now(), job);
        if (row)
          event(
            String(row.project),
            Number(row.revision),
            "render.failed",
            row.trace ? String(row.trace) : undefined,
          );
      });
    },
    job(a: Actor, id: string, rev: number, now = Date.now()) {
      access(a, id);
      return transaction(() => {
        expire(now);
        return db
          .prepare("SELECT job,status FROM jobs WHERE project=? AND revision=? ORDER BY rowid DESC LIMIT 1")
          .get(id, rev);
      });
    },
    save(a: Actor, id: string, rev: number, bytes: Uint8Array, job: string) {
      transaction(() => {
        if (
          !db
            .prepare(
              "UPDATE jobs SET status='ready',updated=? WHERE job=? AND project=? AND revision=? AND status='rendering' AND lease>?",
            )
            .run(Date.now(), job, id, rev, Date.now()).changes
        )
          throw changed();
        access(a, id, "editor");
        if (!db.prepare("UPDATE projects SET export=? WHERE id=? AND revision=?").run(bytes, id, rev).changes)
          throw changed();
        event(id, rev, "render.ready", a.trace);
      });
    },
    rendered(a: Actor, id: string) {
      access(a, id);
      return Boolean(
        db.prepare("SELECT export IS NOT NULL AS ready FROM projects WHERE id=?").get(id)?.ready,
      );
    },
    video(a: Actor, id: string, rev: number) {
      access(a, id);
      const row = db.prepare("SELECT export FROM projects WHERE id=? AND revision=?").get(id, rev);
      if (!(row?.export instanceof Uint8Array)) throw missing();
      return row.export;
    },
  };
}
export type Store = ReturnType<typeof openStore>;
