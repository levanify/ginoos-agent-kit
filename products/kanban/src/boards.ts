/** Projects, their history and notices. Every change to a project goes through `commit`. */
import {
  Database,
  type DatabaseError,
  DatabaseErrors,
  type DatabaseService,
  once,
} from "@agent-kit/database/effect";
import { Context, DateTime, Effect, Layer, Schema } from "effect";
import {
  apply,
  concerned,
  emptyProject,
  need,
  told,
  validate,
} from "./engine.js";
import type {
  Change,
  Event,
  Filter,
  Notice,
  Project,
  Session,
  Task,
} from "./model.js";
import {
  Conflict,
  Forbidden,
  Invalid,
  Missing,
  type Refused,
} from "./refusals.js";
import { ROLE } from "./schema.js";
import { select } from "./select.js";

export type Listed = Pick<Project, "key" | "name" | "archived" | "revision">;

/** What one visitor can do in one organization. */
export interface Workspace {
  readonly get: (project: string) => Effect.Effect<Project, Missing>;
  readonly commit: (change: Change) => Effect.Effect<Event, Refused>;
  /**
   * The IDs of everybody whom a change can assign or notify. A host with a large directory needs only these people,
   * and the actor, as `members` of the session that commits it, and names in `asked` for whom it looked.
   */
  readonly concerns: (change: Change) => Effect.Effect<string[]>;
  readonly unread: Effect.Effect<number>;
  /** The latest 100 before this ID. */
  readonly inbox: (before?: number) => Effect.Effect<Notice[], Invalid>;
  /** Up to this ID and with it. */
  readonly markRead: (
    through: number,
  ) => Effect.Effect<{ updated: number }, Invalid | Forbidden>;
  readonly list: Effect.Effect<Listed[]>;
  readonly search: (
    filter: Filter,
    project?: string,
  ) => Effect.Effect<Task[], Missing>;
  readonly history: (
    project: string,
    after?: number,
    limit?: number,
  ) => Effect.Effect<Event[], Invalid | Missing>;
}

/** JSON that this file wrote. It was checked before, so that old projects open whatever is asked of new ones. */
const written = <T extends object>() =>
  Schema.fromJsonString(
    Schema.declare((value): value is T => typeof value === "object" && !!value),
  );
const Snapshot = Schema.Struct({ snapshot: written<Project>() });
const Done = Schema.Struct({ payload: Schema.String, event: written<Event>() });
const Happened = Schema.Struct({ event: written<Event>() });
const Told = Schema.Struct({
  id: Schema.Finite,
  notice: written<Omit<Notice, "id" | "seen">>(),
  seen: Schema.Boolean,
});
const Count = Schema.Struct({ n: Schema.Finite });

export const READ_ONLY = "Read-only session";
/** Sessions are constructed by the trusted host, never from request bodies. */
export const membership = (s: Session) =>
  need(
    s.organization && s.members.some((m) => m.id === s.actor.id),
    Forbidden,
    "Organization membership required",
  );

const isFault = (error: unknown): error is DatabaseError =>
  DatabaseErrors.some((Kind) => error instanceof Kind);
function workspaceOf(db: DatabaseService, s: Session): Workspace {
  const org = s.organization;
  /** As the role that sees the rows of this organization and no others. */
  const own = {
    as: { role: ROLE, settings: { "app.org": org } },
  };
  /**
   * The only way to the database. Callers can do nothing about a fault of it: they hear that it failed, and the log
   * has the rest.
   */
  const inOrg = <A, E, R>(work: Effect.Effect<A, E, R>, lock?: string) =>
    db
      .transaction(work, { ...own, lock })
      .pipe(Effect.catchIf(isFault, Effect.die));
  const inboxLock = JSON.stringify(["inbox", org]);
  const outcome = Effect.fnUntraced(function* (
    operation: string,
    at: string,
    revision?: number,
  ) {
    yield* db.run(
      "INSERT INTO outcomes(org,actor,connection,trace,operation,revision,at) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        org,
        s.actor.id,
        s.actor.agent?.id ?? null,
        s.trace ?? null,
        operation,
        revision ?? null,
        at,
      ],
    );
  });
  const now = Effect.map(DateTime.now, DateTime.formatIso);
  const mayWrite = Effect.fromResult(need(s.write, Forbidden, READ_ONLY));

  const stored = (project: string) =>
    db
      .rows(Snapshot)
      .one("SELECT snapshot FROM projects WHERE org=$1 AND project=$2", [
        org,
        project,
      ])
      .pipe(Effect.map((row) => row?.snapshot));
  const find = (project: string) => inOrg(stored(project));
  const get = Effect.fn("Boards.get")(function* (project: string) {
    const found = yield* find(project);
    return yield* Effect.fromResult(need(found, Missing, "Unknown project"));
  });
  const projects = db
    .rows(Snapshot)
    .all("SELECT snapshot FROM projects WHERE org=$1 ORDER BY project", [org])
    .pipe(
      Effect.map((rows) => rows.map(({ snapshot }) => snapshot)),
      (work) => inOrg(work),
    );

  /** Makes the change, in the transaction that holds the lock of its project. */
  const change = Effect.fnUntraced(function* (
    cmd: Change,
    token: string | null,
  ) {
    const { project, edits, expectedRevision } = cmd;
    const isNew = edits[0]?.type === "createProject";
    const current = yield* stored(project);
    if (!current && !isNew)
      return yield* new Missing({ message: "Unknown project" });
    if (
      expectedRevision !== undefined &&
      expectedRevision !== (current?.revision ?? 0)
    )
      return yield* new Conflict(
        isNew
          ? { message: "Project key already in use" }
          : { message: "Project changed.", next: "Reload before retrying." },
      );
    const { asked } = s;
    if (asked && !concerned(current, edits).every((id) => asked.includes(id)))
      return yield* new Conflict({
        message: "This concerns somebody else since you asked.",
        next: "Ask the directory again.",
      });
    const p = current ?? emptyProject(project, s.actor.id);
    const at = yield* now;
    const notices: { to: string; notice: string }[] = [];
    const changes: Event["edits"] = [];
    for (const action of edits) {
      const previous =
        "task" in action
          ? p.tasks.find((t) => t.id === action.task)?.assignee
          : null;
      const item = yield* Effect.fromResult(apply(p, action, s, at));
      changes.push(item ? { action, task: item.id } : { action });
      if (!item) continue;
      const { reason, to } = told(action, item, previous);
      const { id: task, title } = item;
      const notice = JSON.stringify({
        at,
        author: s.actor,
        task,
        title,
        reason,
      });
      for (const recipient of to)
        if (
          recipient !== s.actor.id &&
          s.members.some((m) => m.id === recipient)
        )
          notices.push({ to: recipient, notice });
    }
    yield* Effect.fromResult(validate(p));
    p.revision++;
    const { revision } = p;
    const event: Event = { revision, author: s.actor, at, edits: changes };
    yield* db.run(
      "INSERT INTO projects(org,project,snapshot) VALUES($1,$2,$3) ON CONFLICT(org,project) DO UPDATE SET snapshot=excluded.snapshot",
      [org, project, JSON.stringify(p)],
    );
    yield* db.run(
      "INSERT INTO history(org,project,revision,token,payload,event) VALUES($1,$2,$3,$4,$5,$6)",
      [
        org,
        project,
        revision,
        token,
        token ? JSON.stringify(cmd) : null,
        JSON.stringify(event),
      ],
    );
    yield* outcome("commit", at, revision);
    if (notices.length) {
      // Held to the end, so that a notice never appears below a number that its reader has already seen.
      yield* db.lock(inboxLock);
      yield* db.run(
        "INSERT INTO inbox(org,recipient,notice) SELECT $1,recipient,notice FROM unnest($2::text[],$3::text[]) WITH ORDINALITY AS n(recipient,notice,place) ORDER BY place",
        [org, notices.map(({ to }) => to), notices.map(({ notice }) => notice)],
      );
    }
    return event;
  });

  return {
    get,
    commit: Effect.fn("Boards.commit")(function* (cmd: Change) {
      yield* mayWrite;
      const { project, requestId, expectedRevision } = cmd;
      if (s.delegated && (!requestId || expectedRevision === undefined))
        return yield* new Invalid({
          message: "A Kit commit needs requestId and expectedRevision",
        });
      const token = requestId
        ? JSON.stringify([s.actor.id, s.actor.agent?.id, requestId])
        : null;
      return yield* once(
        {
          ...own,
          id: token === null ? undefined : [org, project, token],
          print: JSON.stringify(cmd),
          reused: "refuse",
          lock: JSON.stringify(["project", org, project]),
          // The history has the ID and the answer of each change, so it is where they are looked up.
          receipts: {
            find: () =>
              db
                .rows(Done)
                .one(
                  "SELECT payload,event FROM history WHERE org=$1 AND project=$2 AND token=$3",
                  [org, project, token],
                )
                .pipe(
                  Effect.map(
                    (row) => row && { print: row.payload, answer: row.event },
                  ),
                ),
            keep: () => Effect.void,
          },
        },
        change(cmd, token),
      ).pipe(
        Effect.catchTag(
          "ChangeIdReused",
          () =>
            new Conflict({
              message: "Request ID already used with different edits",
            }),
        ),
        Effect.catchIf(isFault, Effect.die),
        Effect.provideService(Database, db),
      );
    }),
    concerns: ({ project, edits }) =>
      Effect.map(find(project), (p) => concerned(p, edits)),
    unread: db
      .rows(Count)
      .one(
        "SELECT count(*) AS n FROM inbox WHERE org=$1 AND recipient=$2 AND NOT seen",
        [org, s.actor.id],
      )
      .pipe(
        Effect.map((row) => row?.n ?? 0),
        (work) => inOrg(work),
      ),
    inbox: Effect.fn("Boards.inbox")(function* (
      before = Number.MAX_SAFE_INTEGER,
    ) {
      if (!Number.isSafeInteger(before))
        return yield* new Invalid({ message: "Invalid notification ID" });
      const rows = yield* inOrg(
        db
          .rows(Told)
          .all(
            "SELECT id,notice,seen FROM inbox WHERE org=$1 AND recipient=$2 AND id<$3 ORDER BY id DESC LIMIT 100",
            [org, s.actor.id, before],
          ),
      );
      return rows.map(({ id, notice, seen }) => ({ ...notice, id, seen }));
    }),
    markRead: Effect.fn("Boards.markRead")(function* (through: number) {
      yield* mayWrite;
      if (!Number.isSafeInteger(through) || through <= 0)
        return yield* new Invalid({ message: "Invalid notification ID" });
      const mark = Effect.gen(function* () {
        const updated = yield* db.run(
          "UPDATE inbox SET seen=true WHERE org=$1 AND recipient=$2 AND id<=$3 AND NOT seen",
          [org, s.actor.id, through],
        );
        if (updated) yield* outcome("markRead", yield* now);
        return { updated };
      });
      return yield* inOrg(mark, inboxLock);
    }),
    list: Effect.map(projects, (all) =>
      all.map(({ key, name, archived, revision }) => ({
        key,
        name,
        archived,
        revision,
      })),
    ),
    search: Effect.fn("Boards.search")(function* (
      filter: Filter,
      project?: string,
    ) {
      const all = project
        ? [yield* get(project)]
        : (yield* projects).filter((p) => !p.archived);
      const today = (yield* now).slice(0, 10);
      return all.flatMap((p) => select(p, filter, today));
    }),
    history: Effect.fn("Boards.history")(function* (
      project: string,
      after = 0,
      limit = 100,
    ) {
      yield* get(project);
      if (
        !Number.isSafeInteger(after) ||
        after < 0 ||
        !Number.isSafeInteger(limit) ||
        limit <= 0 ||
        limit > 200
      )
        return yield* new Invalid({ message: "Invalid history range" });
      const rows = yield* inOrg(
        db
          .rows(Happened)
          .all(
            "SELECT event FROM history WHERE org=$1 AND project=$2 AND revision>$3 ORDER BY revision LIMIT $4",
            [org, project, after, limit],
          ),
      );
      return rows.map(({ event }) => event);
    }),
  };
}

export class Boards extends Context.Service<
  Boards,
  {
    /** Fails when the database does not answer. */
    readonly ping: Effect.Effect<void, DatabaseError>;
    readonly in: (session: Session) => Effect.Effect<Workspace, Forbidden>;
  }
>()("agent-kanban/Boards") {
  static readonly layer = Layer.effect(
    Boards,
    Effect.map(Database, (db) =>
      Boards.of({
        ping: Effect.asVoid(db.one("SELECT 1")),
        in: (session) =>
          Effect.fromResult(membership(session)).pipe(
            Effect.map(() => workspaceOf(db, session)),
          ),
      }),
    ),
  );
}
