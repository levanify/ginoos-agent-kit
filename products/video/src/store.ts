import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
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
    create(a: Actor, input: Cut) {
      validateCut(input, []);
      const v = video.parse({ ...input, id: randomUUID(), revision: 1, updated: new Date().toISOString() });
      const org = a.organization;
      const owner = `member:${org}:${a.person.id}` as Principal;
      if (org !== null && !a.principals.includes(owner)) throw denied();
      return transaction(() => {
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
    comment(a: Actor, id: string, rev: number, at: number, body: string) {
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
      return { id: note, revision: rev, at, body, author: by(a) };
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
    save(a: Actor, id: string, rev: number, bytes: Uint8Array) {
      access(a, id, "editor");
      if (!db.prepare("UPDATE projects SET export=? WHERE id=? AND revision=?").run(bytes, id, rev).changes)
        throw changed();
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
