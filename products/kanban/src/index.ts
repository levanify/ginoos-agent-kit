import { DatabaseSync } from "node:sqlite";
import { apply, emptyProject, validate, select } from "./engine.js";
import {
  change,
  key,
  requireThat as check,
  type Session,
  type Project,
  type Change,
  type Event,
  type Filter,
} from "./model.js";
export * from "./model.js";
export { select, report } from "./engine.js";

export type Notice = {
  id: number;
  seen: boolean;
  task: string;
  title: string;
  author: Session["actor"];
  at: string;
  reason: "comment" | "moved" | "assigned";
};
/** Open one store per database. Sessions are constructed by the trusted host, never from request bodies. */
export class Kanban {
  #db: DatabaseSync;
  constructor(path = ":memory:") {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
 PRAGMA busy_timeout=5000;
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS projects (
 org TEXT NOT NULL, project TEXT NOT NULL, snapshot TEXT NOT NULL,
 PRIMARY KEY(org, project));
 CREATE TABLE IF NOT EXISTS inbox(
 id INTEGER PRIMARY KEY, org TEXT NOT NULL, recipient TEXT NOT NULL,
 notice TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS inbox_by_recipient ON inbox(org,recipient,id);
 CREATE TABLE IF NOT EXISTS outcomes(
 id INTEGER PRIMARY KEY,org TEXT NOT NULL,actor TEXT NOT NULL,connection TEXT,
 trace TEXT,operation TEXT NOT NULL,revision INTEGER,at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS history(
 org TEXT NOT NULL,project TEXT NOT NULL, revision INTEGER NOT NULL,
 token TEXT, payload TEXT, event TEXT NOT NULL,
 PRIMARY KEY(org,project,revision),UNIQUE(org,project,token));
 `);
  }
  close() {
    this.#db.close();
  }
  for(session: Session) {
    const s = structuredClone(session),
      db = this.#db,
      org = s.organization;
    check(
      org && s.members.some((m) => m.id === s.actor.id),
      "Organization membership required",
      "forbidden",
    );
    function outcome(operation: string, revision?: number) {
      db.prepare(
        "INSERT INTO outcomes(org,actor,connection,trace,operation,revision,at) VALUES(?,?,?,?,?,?,?)",
      ).run(
        org,
        s.actor.id,
        s.actor.agent?.id ?? null,
        s.trace ?? null,
        operation,
        revision ?? null,
        new Date().toISOString(),
      );
    }
    function find(project: string): Project | undefined {
      const row = db
        .prepare("SELECT snapshot FROM projects WHERE org=? AND project=?")
        .get(org, key.parse(project));
      if (row) return JSON.parse(String(row.snapshot));
    }
    function get(project: string) {
      const p = find(project);
      check(p, "Unknown project", "missing");
      return p;
    }
    function projects(): Project[] {
      return db
        .prepare("SELECT snapshot FROM projects WHERE org=? ORDER BY project")
        .all(org)
        .map((row) => JSON.parse(String(row.snapshot)));
    }
    function commit(input: Change): Event {
      check(s.write, "Read-only session", "forbidden");
      const cmd = change.parse(input);
      const { project, edits, expectedRevision, requestId } = cmd;
      if (s.delegated)
        check(
          requestId && expectedRevision !== undefined,
          "A Kit commit needs requestId and expectedRevision",
        );
      const token = requestId
        ? JSON.stringify([s.actor.id, s.actor.agent?.id, requestId])
        : null;
      db.exec("BEGIN IMMEDIATE");
      try {
        if (token) {
          const prior = db
            .prepare(
              "SELECT payload,event FROM history WHERE org=? AND project=? AND token=?",
            )
            .get(org, project, token);
          if (prior) {
            check(
              prior.payload === JSON.stringify(cmd),
              "Request ID already used with different edits",
              "conflict",
            );
            db.exec("COMMIT");
            return JSON.parse(String(prior.event));
          }
        }
        const current = find(project);
        check(
          current || edits[0].type === "createProject",
          "Unknown project",
          "missing",
        );
        const p = current ?? emptyProject(project, s.actor.id);
        check(
          expectedRevision === undefined || expectedRevision === p.revision,
          "Project changed. Reload before retrying.",
          "conflict",
        );
        const at = new Date().toISOString();
        const notify = db.prepare(
          "INSERT INTO inbox(org,recipient,notice) VALUES(?,?,?)",
        );
        const changes = edits.map((action) => {
          const previous =
            "task" in action
              ? p.tasks.find((t) => t.id === action.task)?.assignee
              : null;
          const task = apply(p, action, s, at);
          if (task) {
            const item = p.tasks.find((t) => t.id === task)!;
            const recipients = new Set<string>();
            if (item.assignee && item.assignee !== previous)
              recipients.add(item.assignee);
            if (action.type === "comment" || action.type === "move") {
              recipients.add(item.reporter);
              if (item.assignee) recipients.add(item.assignee);
            }
            recipients.delete(s.actor.id);
            for (const recipient of recipients) {
              if (s.members.some((m) => m.id === recipient))
                notify.run(
                  org,
                  recipient,
                  JSON.stringify({
                    at,
                    author: s.actor,
                    task,
                    title: item.title,
                    reason:
                      action.type === "comment"
                        ? "comment"
                        : action.type === "move"
                          ? "moved"
                          : "assigned",
                  }),
                );
            }
          }
          return task ? { action, task } : { action };
        });
        validate(p);
        const event = {
          revision: ++p.revision,
          author: s.actor,
          at,
          edits: changes,
        };
        db.prepare(
          "INSERT INTO projects VALUES(?,?,?) ON CONFLICT(org,project) DO UPDATE SET snapshot=excluded.snapshot",
        ).run(org, project, JSON.stringify(p));
        db.prepare("INSERT INTO history VALUES(?,?,?,?,?,?)").run(
          org,
          project,
          p.revision,
          token,
          token ? JSON.stringify(cmd) : null,
          JSON.stringify(event),
        );
        outcome("commit", p.revision);
        db.exec("COMMIT");
        return event;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    return {
      get,
      commit,
      unread: () =>
        Number(
          db
            .prepare(
              "SELECT COUNT(*) AS n FROM inbox WHERE org=? AND recipient=? AND seen=0",
            )
            .get(org, s.actor.id)!.n,
        ),
      inbox: (before = Number.MAX_SAFE_INTEGER): Notice[] =>
        db
          .prepare(
            "SELECT id,notice,seen FROM inbox WHERE org=? AND recipient=? AND id<? ORDER BY id DESC LIMIT 100",
          )
          .all(org, s.actor.id, before)
          .map((r) => ({
            ...JSON.parse(String(r.notice)),
            id: Number(r.id),
            seen: !!r.seen,
          })),
      markRead: (through: number) => {
        check(s.write, "Read-only session", "forbidden");
        check(
          Number.isSafeInteger(through) && through > 0,
          "Invalid notification ID",
        );
        db.exec("BEGIN IMMEDIATE");
        try {
          const updated = db
            .prepare(
              "UPDATE inbox SET seen=1 WHERE org=? AND recipient=? AND id<=? AND seen=0",
            )
            .run(org, s.actor.id, through).changes;
          if (updated) outcome("markRead");
          db.exec("COMMIT");
          return { updated };
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      list: () =>
        projects().map(({ key, name, archived, revision }) => ({
          key,
          name,
          archived,
          revision,
        })),
      search: (filter: Filter = {}, project?: string) =>
        (project
          ? [get(project)]
          : projects().filter((p) => !p.archived)
        ).flatMap((p) => select(p, filter)),
      history: (project: string, after = 0, limit = 100): Event[] => {
        get(project);
        check(
          Number.isSafeInteger(after) &&
            after >= 0 &&
            Number.isSafeInteger(limit) &&
            limit > 0 &&
            limit <= 200,
          "Invalid history range",
        );
        return db
          .prepare(
            "SELECT event FROM history WHERE org=? AND project=? AND revision>? ORDER BY revision LIMIT ?",
          )
          .all(org, project, after, limit)
          .map((r) => JSON.parse(String(r.event)));
      },
    };
  }
}
export type Workspace = ReturnType<Kanban["for"]>;
