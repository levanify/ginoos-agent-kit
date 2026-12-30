import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  type AgentIdentity,
  type Identity,
  type Principal,
  ROLES,
  type Role,
  roleFrom,
  type Share,
} from "@agent-access/client";
import { z } from "zod";
import {
  type Cut,
  changed,
  comment,
  duration,
  invalid,
  type Media,
  media,
  Refusal,
  savedVersion,
  summary,
  type Video,
  validateCut,
  video,
} from "./engine.ts";
import { migrate, transaction } from "./schema.ts";

/** Who asks: a person in the browser, or an agent for a person. Without an organization it is their own work. */
export type Actor = Identity & {
  organization: string | null;
  scopes: AgentIdentity["scopes"];
  trace?: string | null;
  agent?: AgentIdentity["agent"];
};
/** A project that this actor may open in this role. Only `access` makes one. */
type Project = { id: string; organization: string | null; role: Role };
/** The right to render one revision. Only `begin` makes one, for an editor. */
export type Lease = { job: string; video: string; revision: number; actor: Actor };

const LEASE = 5 * 60_000;
const MEDIA_LIMIT = 256 * 1024 * 1024;
const rows = {
  project: z.object({ organization: z.string().nullable(), owner: z.string() }),
  share: z.object({ principal: z.custom<Principal>((p) => typeof p === "string"), role: z.enum(ROLES) }),
  receipt: z.object({ hash: z.string(), project: z.string(), result: z.string() }),
  job: z.object({ job: z.string(), status: z.enum(["rendering", "ready", "failed"]) }),
  ended: z.object({ project: z.string(), revision: z.number(), trace: z.string().nullable() }),
};
/** People reach their own work from everywhere. An agent does only if it was let in without an organization. */
const reachesOwn = ({ agent, organization }: Actor) => !agent || organization === null;
const by = (actor: Actor) => actor.person.name + (actor.agent ? " via " + actor.agent.name : "");
const missing = () => new Refusal(404, "not_found", "Video or asset unavailable.");
const denied = () => new Refusal(403, "not_allowed", "This action needs a higher project role.");
const digest = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");

/**
 * The only owner of the database. Everything about a project goes through `reads` or `changes`, which say
 * the least role it needs. They look that role up before anything else happens.
 */
export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL");
  migrate(db);
  // `lower` of SQLite knows only A to Z. One letter with an accent can also be written as two characters.
  db.function("folded", { deterministic: true }, (text) => String(text).normalize("NFC").toLowerCase());

  function access(actor: Actor, id: string, least: Role = "viewer"): Project {
    const row = db.prepare("SELECT organization,owner FROM projects WHERE id=?").get(id);
    if (!row) throw missing();
    const { organization, owner } = rows.project.parse(row);
    const own = reachesOwn(actor) && actor.person.id === owner;
    const role =
      organization === null ? own && "owner" : roleFrom(sharesOf({ id }), actor, { sharePublicly: false });
    if (!role) throw missing();
    if (ROLES.indexOf(role) < ROLES.indexOf(least)) throw denied();
    return { id, organization, role };
  }
  /** What needs `least` and changes nothing. */
  function reads<Input extends unknown[], T>(
    least: Role,
    work: (project: Project, actor: Actor, ...input: Input) => T,
  ) {
    return (actor: Actor, id: string, ...input: Input) => work(access(actor, id, least), actor, ...input);
  }
  /** What needs `least` and writes. All of it is saved, or nothing. */
  function changes<Input extends unknown[], T>(
    least: Role,
    work: (project: Project, actor: Actor, ...input: Input) => T,
  ) {
    return (actor: Actor, id: string, ...input: Input) =>
      transaction(db, () => work(access(actor, id, least), actor, ...input));
  }

  function sharesOf({ id }: Pick<Project, "id">): Share[] {
    return db
      .prepare("SELECT principal,role FROM shares WHERE project=?")
      .all(id)
      .map((row) => rows.share.parse(row));
  }
  function latest({ id }: Project): Video {
    const row = db.prepare("SELECT data FROM projects WHERE id=?").get(id);
    return video.parse(JSON.parse(String(row?.data)));
  }
  function past({ id }: Project, revision: number): Video {
    const row = db.prepare("SELECT data FROM versions WHERE project=? AND revision=?").get(id, revision);
    if (!row) throw missing();
    return video.parse(JSON.parse(String(row.data)));
  }
  function assetsOf({ id }: Project): Media[] {
    return db
      .prepare("SELECT meta FROM assets WHERE project=? ORDER BY rowid")
      .all(id)
      .map((row) => media.parse(JSON.parse(String(row.meta))));
  }
  function keepVersion(actor: Actor, v: Video) {
    db.prepare("INSERT INTO versions(project,revision,author,updated,data) VALUES(?,?,?,?,?)").run(
      v.id,
      v.revision,
      by(actor),
      v.updated,
      JSON.stringify(v),
    );
    return v;
  }
  function event(project: string, revision: number, kind: string, trace: string | null = null) {
    db.prepare("INSERT INTO events(id,project,revision,kind,trace,at) VALUES(?,?,?,?,?,?)").run(
      randomUUID(),
      project,
      revision,
      kind,
      trace,
      Date.now(),
    );
  }

  /**
   * Does something at most once for each key of a connection. A retry gets the first `result` and runs
   * `work` no more. The same key with another input is refused.
   */
  function once(
    actor: Actor,
    action: "create" | "comment" | "upload",
    key: string | undefined,
    input: unknown,
    work: () => { project: string; revision: number; result: string },
  ): { project: string; result: string } {
    const intent = [actor.person.id, actor.organization ?? "", actor.agent?.id ?? "", action, key ?? null];
    const row = db
      .prepare(
        "SELECT hash,project,result FROM receipts WHERE person=? AND organization=? AND connection=? AND action=? AND intent=?",
      )
      .get(...intent);
    if (row) {
      const prior = rows.receipt.parse(row);
      access(actor, prior.project, action === "create" ? "editor" : "commenter");
      if (prior.hash !== digest(JSON.stringify(input)))
        invalid("This operationKey has different input. Check the first result.");
      return prior;
    }
    const { project, revision, result } = work();
    event(project, revision, action, actor.trace);
    if (key)
      db.prepare(
        "INSERT INTO receipts(person,organization,connection,action,intent,hash,project,result) VALUES(?,?,?,?,?,?,?,?)",
      ).run(...intent, digest(JSON.stringify(input)), project, result);
    return { project, result };
  }

  /** Frees the encoder from workers that stopped renewing their lease. */
  function expire(now: number) {
    const ended = db
      .prepare(
        "UPDATE jobs SET status='failed',updated=? WHERE status='rendering' AND lease<=? RETURNING project,revision,trace",
      )
      .all(now, now);
    for (const row of ended) {
      const { project, revision, trace } = rows.ended.parse(row);
      event(project, revision, "render.expired", trace);
    }
  }

  return {
    close: () => db.close(),
    access,

    /** The 30 projects changed last that this actor may open. */
    list(actor: Actor, search: string) {
      return db
        .prepare(
          `SELECT id,title,revision,updated FROM projects WHERE instr(folded(title),folded(?))>0 AND
    ((organization IS NULL AND owner=? AND ?) OR id IN
    (SELECT project FROM shares WHERE principal IN (SELECT value FROM json_each(?))))
    ORDER BY updated DESC,rowid DESC LIMIT 30`,
        )
        .all(search, actor.person.id, Number(reachesOwn(actor)), JSON.stringify(actor.principals))
        .map((row) => summary.parse(row));
    },
    create(actor: Actor, input: Cut, key?: string) {
      validateCut(input, []);
      const v = video.parse({ ...input, id: randomUUID(), revision: 1, updated: new Date().toISOString() });
      const { organization, person } = actor;
      const owner: Principal = `member:${organization}:${person.id}`;
      if (organization !== null && !actor.principals.includes(owner)) throw denied();
      return transaction(db, () => {
        const { project } = once(actor, "create", key, input, () => {
          db.prepare(
            "INSERT INTO projects(id,organization,owner,title,revision,updated,data) VALUES(?,?,?,?,?,?,?)",
          ).run(v.id, organization, person.id, v.title, v.revision, v.updated, JSON.stringify(v));
          if (organization !== null)
            db.prepare("INSERT INTO shares(project,principal,role) VALUES(?,?,'owner')").run(v.id, owner);
          keepVersion(actor, v);
          return { project: v.id, revision: v.revision, result: v.id };
        });
        return past(access(actor, project, "editor"), 1);
      });
    },

    read: reads("viewer", latest),
    /** Saves what `change` makes of the cut as the next revision. Refuses when `revision` is not the latest. */
    edit: changes("editor", (project, actor, revision: number, change: (now: Video) => Cut) => {
      const now = latest(project);
      if (now.revision !== revision) throw changed();
      const next = {
        ...change(now),
        id: project.id,
        revision: revision + 1,
        updated: new Date().toISOString(),
      };
      const parsed = video.safeParse(next);
      if (!parsed.success) invalid("Check the sequence length and clip settings.");
      const v = parsed.data;
      validateCut(v, assetsOf(project));
      db.prepare("UPDATE projects SET title=?,revision=?,updated=?,data=?,export=NULL WHERE id=?").run(
        v.title,
        v.revision,
        v.updated,
        JSON.stringify(v),
        v.id,
      );
      return keepVersion(actor, v);
    }),
    history: reads("viewer", ({ id }) =>
      db
        .prepare(
          "SELECT revision,author,updated FROM versions WHERE project=? ORDER BY revision DESC LIMIT 100",
        )
        .all(id)
        .map((row) => savedVersion.parse(row)),
    ),
    past: reads("viewer", (project, _actor, revision: number) => past(project, revision)),

    shares: reads("viewer", sharesOf),
    share: changes("owner", ({ id }, _actor, { principal, role }: Share) => {
      db.prepare("INSERT OR REPLACE INTO shares(project,principal,role) VALUES(?,?,?)").run(
        id,
        principal,
        role,
      );
    }),
    unshare: changes("owner", ({ id }, _actor, principal: Principal) => {
      db.prepare("DELETE FROM shares WHERE project=? AND principal=?").run(id, principal);
    }),

    notes: reads("viewer", ({ id }) =>
      db
        .prepare(
          "SELECT id,revision,at,author,body,created,resolved FROM notes WHERE project=? ORDER BY created DESC LIMIT 200",
        )
        .all(id)
        .map((row) => comment.parse(row)),
    ),
    comment: changes(
      "commenter",
      (project, actor, revision: number, at: number, body: string, key?: string) => {
        const { id } = project;
        const { result } = once(actor, "comment", key, { id, rev: revision, at, body }, () => {
          const v = latest(project);
          if (v.revision !== revision) throw changed();
          if (at > duration(v) + 0.001) invalid("Place the comment inside the timeline.");
          const note = randomUUID();
          db.prepare(
            "INSERT INTO notes(project,id,revision,at,author,body,created,resolved) VALUES(?,?,?,?,?,?,?,0)",
          ).run(id, note, revision, at, by(actor), body, new Date().toISOString());
          return { project: id, revision, result: note };
        });
        const row = db
          .prepare("SELECT id,revision,at,body,author FROM notes WHERE project=? AND id=?")
          .get(id, result);
        if (!row) throw missing();
        return comment.parse(row);
      },
    ),
    resolve: changes("editor", ({ id }, _actor, note: string, resolved: boolean) => {
      const { changes } = db
        .prepare("UPDATE notes SET resolved=? WHERE project=? AND id=?")
        .run(Number(resolved), id, note);
      if (!changes) throw missing();
      return { id: note, resolved };
    }),

    assets: reads("viewer", assetsOf),
    asset: reads("viewer", ({ id }, _actor, asset: string) => {
      const row = db.prepare("SELECT bytes FROM assets WHERE project=? AND id=?").get(id, asset);
      if (!(row?.bytes instanceof Uint8Array)) throw missing();
      return row.bytes;
    }),
    add: changes("editor", (project, actor, meta: Media, bytes: Uint8Array, key?: string) => {
      const { id } = project;
      const file = { id, name: meta.name, type: meta.type, file: digest(bytes) };
      const { result } = once(actor, "upload", key, file, () => {
        const total = assetsOf(project).reduce((sum, m) => sum + m.bytes, bytes.length);
        if (total > MEDIA_LIMIT) invalid("Project media limit is 256 MiB.");
        db.prepare("INSERT INTO assets(project,id,meta,bytes) VALUES(?,?,?,?)").run(
          id,
          meta.id,
          JSON.stringify(meta),
          bytes,
        );
        return { project: id, revision: latest(project).revision, result: meta.id };
      });
      const kept = assetsOf(project).find((m) => m.id === result);
      if (!kept) throw missing();
      return kept;
    }),

    /** Takes the one encoder for five minutes. `renew` keeps it, and `save` or `fail` gives it back. */
    begin: changes("editor", (project, actor, revision: number, now: number = Date.now()): Lease => {
      if (latest(project).revision !== revision) throw changed();
      expire(now);
      if (db.prepare("SELECT job FROM jobs WHERE status='rendering' LIMIT 1").get())
        throw new Refusal(503, "busy", "Encoder in use. Check render_status.");
      const job = randomUUID();
      db.prepare(
        "INSERT INTO jobs(job,project,revision,status,lease,trace,updated) VALUES(?,?,?,'rendering',?,?,?)",
      ).run(job, project.id, revision, now + LEASE, actor.trace ?? null, now);
      event(project.id, revision, "render.started", actor.trace);
      return { job, video: project.id, revision, actor };
    }),
    renew({ job }: Lease, now = Date.now()) {
      db.prepare("UPDATE jobs SET lease=? WHERE job=? AND status='rendering' AND lease>?").run(
        now + LEASE,
        job,
        now,
      );
    },
    fail({ job, video, revision, actor }: Lease, now = Date.now()) {
      transaction(db, () => {
        const { changes } = db
          .prepare("UPDATE jobs SET status='failed',updated=? WHERE job=? AND status='rendering'")
          .run(now, job);
        if (changes) event(video, revision, "render.failed", actor.trace);
      });
    },
    /** Refuses a render whose lease ended, whose cut changed or whose person may no longer edit. */
    save({ job, video, revision, actor }: Lease, bytes: Uint8Array, now = Date.now()) {
      transaction(db, () => {
        const held = db
          .prepare("UPDATE jobs SET status='ready',updated=? WHERE job=? AND status='rendering' AND lease>?")
          .run(now, job, now);
        if (!held.changes) throw changed();
        access(actor, video, "editor");
        const kept = db
          .prepare("UPDATE projects SET export=? WHERE id=? AND revision=?")
          .run(bytes, video, revision);
        if (!kept.changes) throw changed();
        event(video, revision, "render.ready", actor.trace);
      });
    },
    job: changes("viewer", ({ id }, _actor, revision: number, now: number = Date.now()) => {
      expire(now);
      const row = db
        .prepare("SELECT job,status FROM jobs WHERE project=? AND revision=? ORDER BY rowid DESC LIMIT 1")
        .get(id, revision);
      return row && rows.job.parse(row);
    }),
    rendered: reads("viewer", ({ id }) => {
      const row = db.prepare("SELECT export IS NOT NULL AS ready FROM projects WHERE id=?").get(id);
      return Boolean(row?.ready);
    }),
    video: reads("viewer", ({ id }, _actor, revision: number) => {
      const row = db.prepare("SELECT export FROM projects WHERE id=? AND revision=?").get(id, revision);
      if (!(row?.export instanceof Uint8Array)) throw missing();
      return row.export;
    }),
  };
}
export type Store = ReturnType<typeof openStore>;
