import {
  type Database,
  openDatabase,
  type Sql,
  type Transaction,
} from "@agent-kit/database";
import {
  apply,
  concerned,
  emptyProject,
  type Reason,
  select,
  told,
  validate,
} from "./engine.js";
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
import { MIGRATIONS, OLD, ROLE } from "./schema.js";
export * from "./model.js";
export { select, report } from "./engine.js";

export type Notice = {
  id: number;
  seen: boolean;
  task: string;
  title: string;
  author: Session["actor"];
  at: string;
  reason: Reason;
};
/** Only for boards on a server. */
export type OpenOptions = {
  /** Most connections to a server at once. 5 if left out. */
  pool?: number | undefined;
  /** Fills a new, empty database on a server from the SQLite file of a version before 0.4.0. */
  sqliteFile?: string | undefined;
};
/** Sessions are constructed by the trusted host, never from request bodies. */
export class Kanban {
  #db: Database;
  private constructor(db: Database) {
    this.#db = db;
  }
  /**
   * `postgres://...`, a folder, or `memory:`, which is gone when the process ends. The SQLite file of a version
   * before 0.4.0 moves by itself. Open a folder once: a second process needs a server.
   */
  static async open(url = "memory:", options: OpenOptions = {}) {
    return new Kanban(
      await openDatabase({
        url,
        name: "kanban",
        migrations: MIGRATIONS,
        pool: options.pool,
        sqlite: { ...OLD, file: options.sqliteFile },
      }),
    );
  }
  close() {
    return this.#db.close();
  }
  /** Fails when the database does not answer. */
  async ping() {
    await this.#db.one("SELECT 1");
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
    /** The only way to the database: as the role that sees the rows of this organization and no others. */
    const own = <T>(work: (sql: Transaction) => Promise<T>, lock?: string) =>
      db.transaction(work, {
        as: { role: ROLE, settings: { "app.org": org } },
        ...(lock && { lock }),
      });
    const inboxLock = JSON.stringify(["inbox", org]);
    const outcome = (sql: Sql, operation: string, revision?: number) =>
      sql.run(
        "INSERT INTO outcomes(org,actor,connection,trace,operation,revision,at) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          org,
          s.actor.id,
          s.actor.agent?.id ?? null,
          s.trace ?? null,
          operation,
          revision ?? null,
          new Date().toISOString(),
        ],
      );
    async function find(
      sql: Sql,
      project: string,
    ): Promise<Project | undefined> {
      const row = await sql.one<{ snapshot: string }>(
        "SELECT snapshot FROM projects WHERE org=$1 AND project=$2",
        [org, key.parse(project)],
      );
      return row && JSON.parse(row.snapshot);
    }
    async function get(project: string) {
      const p = await own((sql) => find(sql, project));
      check(p, "Unknown project", "missing");
      return p;
    }
    async function projects(): Promise<Project[]> {
      const rows = await own((sql) =>
        sql.all<{ snapshot: string }>(
          "SELECT snapshot FROM projects WHERE org=$1 ORDER BY project",
          [org],
        ),
      );
      return rows.map((row) => JSON.parse(row.snapshot));
    }
    async function commit(input: Change): Promise<Event> {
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
      return own(
        async (sql) => {
          const prior =
            token &&
            (await sql.one<{ payload: string; event: string }>(
              "SELECT payload,event FROM history WHERE org=$1 AND project=$2 AND token=$3",
              [org, project, token],
            ));
          if (prior) {
            check(
              prior.payload === JSON.stringify(cmd),
              "Request ID already used with different edits",
              "conflict",
            );
            return JSON.parse(prior.event);
          }
          const current = await find(sql, project);
          check(
            current || edits[0]?.type === "createProject",
            "Unknown project",
            "missing",
          );
          check(
            expectedRevision === undefined ||
              expectedRevision === (current?.revision ?? 0),
            edits[0]?.type === "createProject"
              ? "Project key already in use"
              : "Project changed. Reload before retrying.",
            "conflict",
          );
          const { asked } = s;
          check(
            !asked ||
              concerned(current, edits).every((id) => asked.includes(id)),
            "This concerns somebody else since you asked. Ask the directory again.",
            "conflict",
          );
          const p = current ?? emptyProject(project, s.actor.id);
          const at = new Date().toISOString();
          const notices: { to: string; notice: string }[] = [];
          const changes = edits.map((action) => {
            const previous =
              "task" in action
                ? p.tasks.find((t) => t.id === action.task)?.assignee
                : null;
            const item = apply(p, action, s, at);
            if (item) {
              const { reason, to } = told(action, item, previous);
              const notice = JSON.stringify({
                at,
                author: s.actor,
                task: item.id,
                title: item.title,
                reason,
              });
              for (const recipient of to)
                if (
                  recipient !== s.actor.id &&
                  s.members.some((m) => m.id === recipient)
                )
                  notices.push({ to: recipient, notice });
            }
            return item ? { action, task: item.id } : { action };
          });
          validate(p);
          const event = {
            revision: ++p.revision,
            author: s.actor,
            at,
            edits: changes,
          };
          await sql.run(
            "INSERT INTO projects(org,project,snapshot) VALUES($1,$2,$3) ON CONFLICT(org,project) DO UPDATE SET snapshot=excluded.snapshot",
            [org, project, JSON.stringify(p)],
          );
          await sql.run(
            "INSERT INTO history(org,project,revision,token,payload,event) VALUES($1,$2,$3,$4,$5,$6)",
            [
              org,
              project,
              p.revision,
              token,
              token ? JSON.stringify(cmd) : null,
              JSON.stringify(event),
            ],
          );
          await outcome(sql, "commit", p.revision);
          if (notices.length) {
            // Held to the end, so that a notice never appears below a number that its reader has already seen.
            await sql.lock(inboxLock);
            await sql.run(
              "INSERT INTO inbox(org,recipient,notice) SELECT $1,recipient,notice FROM unnest($2::text[],$3::text[]) WITH ORDINALITY AS n(recipient,notice,place) ORDER BY place",
              [
                org,
                notices.map(({ to }) => to),
                notices.map(({ notice }) => notice),
              ],
            );
          }
          return event;
        },
        JSON.stringify(["project", org, project]),
      );
    }
    return {
      get,
      commit,
      /**
       * The IDs of everybody whom a change can assign or notify. A host with a large directory needs
       * only these people, and the actor, as `members` of the session that commits it, and names in
       * `asked` for whom it looked.
       */
      concerns: async (input: Change) => {
        const { project, edits } = change.parse(input);
        return concerned(await own((sql) => find(sql, project)), edits);
      },
      unread: async () => {
        const row = await own((sql) =>
          sql.one<{ n: number }>(
            "SELECT count(*) AS n FROM inbox WHERE org=$1 AND recipient=$2 AND NOT seen",
            [org, s.actor.id],
          ),
        );
        return row?.n ?? 0;
      },
      inbox: async (before = Number.MAX_SAFE_INTEGER): Promise<Notice[]> => {
        check(Number.isSafeInteger(before), "Invalid notification ID");
        const rows = await own((sql) =>
          sql.all<{ id: number; notice: string; seen: boolean }>(
            "SELECT id,notice,seen FROM inbox WHERE org=$1 AND recipient=$2 AND id<$3 ORDER BY id DESC LIMIT 100",
            [org, s.actor.id, before],
          ),
        );
        return rows.map(({ id, notice, seen }) => ({
          ...JSON.parse(notice),
          id,
          seen,
        }));
      },
      markRead: async (through: number) => {
        check(s.write, "Read-only session", "forbidden");
        check(
          Number.isSafeInteger(through) && through > 0,
          "Invalid notification ID",
        );
        return own(async (sql) => {
          const updated = await sql.run(
            "UPDATE inbox SET seen=true WHERE org=$1 AND recipient=$2 AND id<=$3 AND NOT seen",
            [org, s.actor.id, through],
          );
          if (updated) await outcome(sql, "markRead");
          return { updated };
        }, inboxLock);
      },
      list: async () =>
        (await projects()).map(({ key, name, archived, revision }) => ({
          key,
          name,
          archived,
          revision,
        })),
      search: async (filter: Filter = {}, project?: string) =>
        (project
          ? [await get(project)]
          : (await projects()).filter((p) => !p.archived)
        ).flatMap((p) => select(p, filter)),
      history: async (
        project: string,
        after = 0,
        limit = 100,
      ): Promise<Event[]> => {
        await get(project);
        check(
          Number.isSafeInteger(after) &&
            after >= 0 &&
            Number.isSafeInteger(limit) &&
            limit > 0 &&
            limit <= 200,
          "Invalid history range",
        );
        const rows = await own((sql) =>
          sql.all<{ event: string }>(
            "SELECT event FROM history WHERE org=$1 AND project=$2 AND revision>$3 ORDER BY revision LIMIT $4",
            [org, project, after, limit],
          ),
        );
        return rows.map((row) => JSON.parse(row.event));
      },
    };
  }
}
export type Workspace = ReturnType<Kanban["for"]>;
