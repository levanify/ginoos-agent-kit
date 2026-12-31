/** How the SQLite file of a version before v0.4 is taken over. Nothing else here knows SQLite. */
import type { SqliteSource } from "@agent-kit/database";

/** What those versions ran, in this order. A file can be from any of them, so this never changes. */
export const STEPS = [
  // v0.1: one workspace in one database.
  `
CREATE TABLE members(id TEXT PRIMARY KEY,name TEXT,role TEXT,token TEXT UNIQUE);
CREATE TABLE records(id TEXT PRIMARY KEY,kind TEXT,body TEXT);
CREATE TABLE history(id TEXT,version INTEGER,actor TEXT,via TEXT,at TEXT,body TEXT,PRIMARY KEY(id,version));
CREATE TABLE receipts(actor TEXT,key TEXT,digest TEXT,result TEXT,PRIMARY KEY(actor,key));
`,
  // v0.3: any number of organizations. v0.2 added the three kit_ tables without a step of its own. A database
  // that v0.2 bound to an organization becomes that organization's, and any other one becomes 'local'.
  `
CREATE TABLE IF NOT EXISTS kit_workspace(singleton INTEGER PRIMARY KEY CHECK(singleton=1),issuer TEXT,project TEXT,organization TEXT);
CREATE TABLE IF NOT EXISTS kit_people(person TEXT PRIMARY KEY,member TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS kit_events(id INTEGER PRIMARY KEY,actor TEXT,connection TEXT,action TEXT,at TEXT,trace TEXT);
ALTER TABLE members RENAME TO old_members;
ALTER TABLE records RENAME TO old_records;
ALTER TABLE history RENAME TO old_history;
ALTER TABLE receipts RENAME TO old_receipts;
CREATE TABLE home AS SELECT coalesce((SELECT organization FROM kit_workspace),'local') AS organization;

CREATE TABLE members(
  organization TEXT NOT NULL, id TEXT NOT NULL,
  person TEXT,
  name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  token TEXT UNIQUE,
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  PRIMARY KEY(organization,id), UNIQUE(organization,person)) STRICT;
INSERT INTO members
  SELECT home.organization, m.id, p.person, m.name, m.role, m.token,
    CASE home.organization WHEN 'local' THEN m.token IS NOT NULL ELSE p.person IS NOT NULL END
  FROM old_members m CROSS JOIN home LEFT JOIN kit_people p ON p.member=m.id ORDER BY m.rowid;

CREATE TABLE records(
  organization TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(organization,id)) STRICT;
INSERT INTO records SELECT home.organization, r.id, r.kind, r.body
  FROM old_records r CROSS JOIN home ORDER BY r.rowid;

CREATE TABLE history(
  organization TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
  actor TEXT NOT NULL, via TEXT NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(organization,id,version)) STRICT;
INSERT INTO history SELECT home.organization, h.id, h.version, h.actor, h.via, h.at, h.body
  FROM old_history h CROSS JOIN home ORDER BY h.rowid;

CREATE TABLE receipts(
  organization TEXT NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
  result TEXT,
  PRIMARY KEY(organization,actor,key)) STRICT;
INSERT INTO receipts SELECT home.organization, r.actor, r.key, r.digest, r.result
  FROM old_receipts r CROSS JOIN home ORDER BY r.rowid;

CREATE TABLE events(
  id INTEGER PRIMARY KEY, organization TEXT NOT NULL,
  actor TEXT NOT NULL, connection TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL,
  trace TEXT) STRICT;
INSERT INTO events SELECT e.id, home.organization, e.actor, e.connection, e.action, e.at, e.trace
  FROM kit_events e CROSS JOIN home;

DROP TABLE home;
DROP TABLE old_members;
DROP TABLE old_records;
DROP TABLE old_history;
DROP TABLE old_receipts;
DROP TABLE kit_workspace;
DROP TABLE kit_people;
DROP TABLE kit_events;
`,
  // Every request reads the records kind by kind. Without it, each reads and sorts all of them.
  `
CREATE INDEX records_of_kind ON records(organization,kind);
`,
] as const;

/** Upgrades a copy of the file, and the file stays as it was. */
export const SQLITE: SqliteSource = {
  upgrade(db) {
    const version = Number(
      db.prepare("PRAGMA user_version").get()?.user_version,
    );
    if (version > STEPS.length)
      throw Error("A newer version of CRM made this database. Update CRM.");
    for (const step of STEPS.slice(version)) db.exec(step);
    // Lists have the latest change first, and members in the order in which they came.
    db.exec(`
ALTER TABLE records ADD COLUMN changed INTEGER;
UPDATE records SET changed=rowid;
ALTER TABLE members ADD COLUMN added INTEGER;
UPDATE members SET added=rowid;`);
  },
  tables: ["members", "records", "history", "receipts", "events"],
};
