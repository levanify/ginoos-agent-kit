import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import type { SqliteSource } from "@miso-agent-stack/database";
import { folded } from "./schema.ts";

/** The most that the database can hold in one file. */
const EXPORT_LIMIT = 200 * 1024 * 1024;

/**
 * Up to 0.3.0 Video kept its data in SQLite. This is only here to take over such a file, and nothing is added to it.
 * These are the steps that those databases went through, oldest first.
 *
 * Databases from before steps were counted have the tables of the first step, some or all of them. That is
 * why it alone says IF NOT EXISTS.
 */
export const STEPS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, organization TEXT, owner TEXT NOT NULL, title TEXT NOT NULL,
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
 CREATE INDEX IF NOT EXISTS discussion ON notes(project,created);`,
];

/** Commits what `work` did, or nothing of it. */
function transaction(db: DatabaseSync, work: () => void) {
  db.exec("BEGIN IMMEDIATE");
  let isDone = false;
  try {
    work();
    db.exec("COMMIT");
    isDone = true;
  } finally {
    if (!isDone) db.exec("ROLLBACK");
  }
}

/** Takes a database to the last step. `user_version` counts the steps it has had. */
export function migrate(db: DatabaseSync, steps = STEPS) {
  const done = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  const newer = `This database is at step ${done()} and this version of Agent Video knows ${steps.length}.`;
  assert.ok(done() <= steps.length, newer);
  // SQLite can only rebuild a table that others refer to while this is off. Each step is checked instead.
  db.exec("PRAGMA foreign_keys=OFF");
  try {
    while (done() < steps.length)
      transaction(db, () => {
        const at = done(); // Asked again: another process may have taken this step while we waited.
        const step = steps[at];
        if (step === undefined) return;
        db.exec(step);
        const broken = db.prepare("PRAGMA foreign_key_check").get();
        assert.equal(broken, undefined, `Step ${at + 1} leaves broken references.`);
        db.exec(`PRAGMA user_version=${at + 1}`);
      });
  } finally {
    db.exec("PRAGMA foreign_keys=ON");
  }
}

/** The old tables as Postgres has them now. As views, because a copy of all films would take a long time. */
const VIEWS = `
 ALTER TABLE projects RENAME TO old_projects;
 CREATE VIEW projects AS SELECT id,rowid AS number,organization,owner,title,folded(title) AS search,revision,updated,data
  FROM old_projects;
 ALTER TABLE assets RENAME TO old_assets;
 CREATE VIEW assets AS SELECT id,rowid AS number,project,meta FROM old_assets;
 ALTER TABLE notes RENAME TO old_notes;
 CREATE VIEW notes AS SELECT id,rowid AS number,project,revision,at,author,body,created,resolved FROM old_notes;
 ALTER TABLE jobs RENAME TO old_jobs;
 CREATE VIEW jobs AS SELECT job,rowid AS number,project,revision,status,lease,trace,updated FROM old_jobs;
 CREATE VIEW files AS
  SELECT project||'/media/'||id AS key,length(bytes) AS size,bytes FROM old_assets
  UNION ALL
  SELECT id||'/export/'||revision,length(export),export FROM old_projects WHERE length(export)<=${EXPORT_LIMIT};`;

export const OLD: SqliteSource = {
  upgrade(db) {
    migrate(db);
    db.function("folded", { deterministic: true }, (text) => folded(String(text)));
    db.exec(VIEWS);
  },
  tables: [
    "projects",
    "shares",
    "versions",
    "assets",
    "notes",
    "receipts",
    "jobs",
    "events",
    "files",
  ],
  leave: ["old_projects", "old_assets", "old_notes", "old_jobs"],
};
