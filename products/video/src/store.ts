import { createHash, randomUUID } from "node:crypto";
import {
  type AgentIdentity,
  type Identity,
  type Principal,
  ROLES,
  type Role,
  roleFrom,
  type Share,
} from "@agent-access/client";
import { type Bucket, type Database, openDatabase, openFiles, type Sql } from "@agent-kit/database";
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
  videoId,
} from "./engine.ts";
import { EXPORT_LIMIT, exportKey, exportsOf, folded, MIGRATIONS, mediaKey } from "./schema.ts";
import { OLD } from "./sqlite.ts";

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

/** What happens once for each key. `result` is the ID of what it makes in that project. */
type Once = {
  action: "create" | "comment" | "upload";
  key: string | undefined;
  input: unknown;
  project: string;
  result: string;
};

const LEASE = 5 * 60_000;
const MEDIA_LIMIT = 256 * 1024 * 1024;
const rows = {
  project: z.object({ organization: z.string().nullable(), owner: z.string() }),
  share: z.object({ principal: z.custom<Principal>((p) => typeof p === "string"), role: z.enum(ROLES) }),
  receipt: z.object({ hash: z.string(), project: z.string(), result: z.string() }),
  job: z.object({ job: z.string(), status: z.enum(["rendering", "ready", "failed"]) }),
};
/** People reach their own work from everywhere. An agent does only if it was let in without an organization. */
const reachesOwn = ({ agent, organization }: Actor) => !agent || organization === null;
const by = (actor: Actor) => actor.person.name + (actor.agent ? " via " + actor.agent.name : "");
const missing = () => new Refusal(404, "not_found", "Video or asset unavailable.");
const denied = () => new Refusal(403, "not_allowed", "This action needs a higher project role.");
const digest = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");

export type StoreOptions = {
  /** `postgres://...`, a folder, `memory:`, or the SQLite file of a version up to 0.3.0. */
  database: string;
  /** Most connections to a server at once. */
  pool?: number | undefined;
  /** An old SQLite file that fills a new, empty database on a server. */
  sqliteFile?: string | undefined;
  /** Where media and exports are kept. Without it, in the database. */
  bucket?: Bucket | undefined;
};
export async function openStore({ database, pool, sqliteFile, bucket }: StoreOptions) {
  const sqlite = { ...OLD, file: sqliteFile };
  const db = await openDatabase({ url: database, name: "video", migrations: MIGRATIONS, pool, sqlite });
  return createStore(db, bucket);
}

/**
 * The only owner of the database. Everything about a project goes through `reads` or `changes`, which say
 * the least role it needs. They look that role up before anything else happens.
 */
export function createStore(db: Database, bucket?: Bucket) {
  const files = openFiles(db, bucket);
  async function access(sql: Sql, actor: Actor, id: string, least: Role = "viewer"): Promise<Project> {
    if (!videoId.safeParse(id).success) throw missing();
    const row = await sql.one("SELECT organization,owner FROM projects WHERE id=$1", [id]);
    if (!row) throw missing();
    const { organization, owner } = rows.project.parse(row);
    const own = reachesOwn(actor) && actor.person.id === owner;
    const role =
      organization === null
        ? own && "owner"
        : roleFrom(await sharesOf(sql, { id }), actor, { sharePublicly: false });
    if (!role) throw missing();
    if (ROLES.indexOf(role) < ROLES.indexOf(least)) throw denied();
    return { id, organization, role };
  }
  /** What needs `least` and changes nothing. */
  function reads<Input extends unknown[], T>(
    least: Role,
    work: (project: Project, ...input: Input) => Promise<T>,
  ) {
    return async (actor: Actor, id: string, ...input: Input) =>
      work(await access(db, actor, id, least), ...input);
  }
  /**
   * What needs `least` and writes. All of it is saved, or nothing. Changes to one project happen one after the other,
   * so what `work` reads of it stays true until it has written.
   */
  const change = <T>(
    actor: Actor,
    id: string,
    least: Role,
    work: (sql: Sql, project: Project) => Promise<T>,
  ) => db.transaction(async (sql) => work(sql, await access(sql, actor, id, least)), { lock: `video:${id}` });
  function changes<Input extends unknown[], T>(
    least: Role,
    work: (sql: Sql, project: Project, actor: Actor, ...input: Input) => Promise<T>,
  ) {
    return (actor: Actor, id: string, ...input: Input) =>
      change(actor, id, least, (sql, project) => work(sql, project, actor, ...input));
  }

  async function sharesOf(sql: Sql, { id }: Pick<Project, "id">): Promise<Share[]> {
    const found = await sql.all("SELECT principal,role FROM shares WHERE project=$1 ORDER BY principal", [
      id,
    ]);
    return found.map((row) => rows.share.parse(row));
  }
  async function latest(sql: Sql, { id }: Project): Promise<Video> {
    const row = await sql.one("SELECT data FROM projects WHERE id=$1", [id]);
    return video.parse(JSON.parse(String(row?.data)));
  }
  async function past(sql: Sql, { id }: Project, revision: number): Promise<Video> {
    const row = await sql.one("SELECT data FROM versions WHERE project=$1 AND revision=$2", [id, revision]);
    if (!row) throw missing();
    return video.parse(JSON.parse(String(row.data)));
  }
  async function assetsOf(sql: Sql, { id }: Project): Promise<Media[]> {
    const found = await sql.all("SELECT meta FROM assets WHERE project=$1 ORDER BY number", [id]);
    return found.map((row) => media.parse(JSON.parse(String(row.meta))));
  }
  async function keepVersion(sql: Sql, actor: Actor, v: Video) {
    await sql.run("INSERT INTO versions(project,revision,author,updated,data) VALUES($1,$2,$3,$4,$5)", [
      ...[v.id, v.revision, by(actor), v.updated],
      JSON.stringify(v),
    ]);
    return v;
  }
  async function event(sql: Sql, project: string, revision: number, kind: string, trace: Actor["trace"]) {
    await sql.run("INSERT INTO events(id,project,revision,kind,trace,at) VALUES($1,$2,$3,$4,$5,$6)", [
      ...[randomUUID(), project, revision, kind],
      ...[trace ?? null, Date.now()],
    ]);
  }

  /**
   * Does something at most once for each key of a connection. A retry gets the first `result` and runs
   * `work` no more. The same key with another input is refused. Of two at the same moment, the second waits here for
   * the receipt of the first. `work` gives the revision that it was done for.
   */
  async function once(
    sql: Sql,
    actor: Actor,
    { action, key, input, ...made }: Once,
    work: () => Promise<number>,
  ): Promise<Pick<Once, "project" | "result">> {
    if (key) {
      const hash = digest(JSON.stringify(input));
      const intent = [
        ...[actor.person.id, actor.organization ?? "", actor.agent?.id ?? ""],
        ...[action, key],
      ];
      const isFirst = await sql.run(
        `INSERT INTO receipts(person,organization,connection,action,intent,hash,project,result)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
        [...intent, hash, made.project, made.result],
      );
      if (!isFirst) {
        const row = await sql.one(
          `SELECT hash,project,result FROM receipts
    WHERE person=$1 AND organization=$2 AND connection=$3 AND action=$4 AND intent=$5`,
          intent,
        );
        const prior = rows.receipt.parse(row);
        await access(sql, actor, prior.project, action === "create" ? "editor" : "commenter");
        if (prior.hash !== hash) invalid("This operationKey has different input. Check the first result.");
        return prior;
      }
    }
    await event(sql, made.project, await work(), action, actor.trace);
    return made;
  }

  /** Ends the renders that `which` finds and notes that, in one statement. */
  const end = (sql: Sql, kind: string, now: number, which: string, value: string | number) =>
    sql.run(
      `WITH ended AS (UPDATE jobs SET status='failed',updated=$1 WHERE status='rendering' AND ${which}
    RETURNING project,revision,trace)
    INSERT INTO events(id,project,revision,kind,trace,at)
    SELECT gen_random_uuid(),project,revision,$2::text,trace,$1 FROM ended`,
      [now, kind, value],
    );
  /** Frees the encoder from workers that stopped renewing their lease. */
  const expire = (sql: Sql, now: number) => end(sql, "render.expired", now, "lease<=$3", now);

  return {
    close: () => db.close(),
    /** Removes files that nothing refers to. The server calls it now and then. */
    sweep: () => files.sweep(),
    access: (actor: Actor, id: string, least?: Role) => access(db, actor, id, least),

    /** The 30 projects changed last that this actor may open. */
    async list(actor: Actor, search: string) {
      const found = await db.all(
        `SELECT id,title,revision,updated FROM projects WHERE strpos(search,$1)>0 AND
    ((organization IS NULL AND owner=$2 AND $3::boolean) OR id IN
    (SELECT project FROM shares WHERE principal=ANY($4::text[])))
    ORDER BY updated DESC,number DESC LIMIT 30`,
        [folded(search), actor.person.id, reachesOwn(actor), actor.principals],
      );
      return found.map((row) => summary.parse(row));
    },
    async create(actor: Actor, input: Cut, key?: string) {
      validateCut(input, []);
      const v = video.parse({ ...input, id: randomUUID(), revision: 1, updated: new Date().toISOString() });
      const { organization, person } = actor;
      const owner: Principal = `member:${organization}:${person.id}`;
      if (organization !== null && !actor.principals.includes(owner)) throw denied();
      return db.transaction(async (sql) => {
        const { project } = await once(
          sql,
          actor,
          { action: "create", key, input, project: v.id, result: v.id },
          async () => {
            await sql.run(
              `INSERT INTO projects(id,organization,owner,title,search,revision,updated,data)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
              [
                ...[v.id, organization, person.id, v.title, folded(v.title)],
                ...[v.revision, v.updated, JSON.stringify(v)],
              ],
            );
            if (organization !== null)
              await sql.run("INSERT INTO shares(project,principal,role) VALUES($1,$2,'owner')", [
                v.id,
                owner,
              ]);
            await keepVersion(sql, actor, v);
            return v.revision;
          },
        );
        return past(sql, await access(sql, actor, project, "editor"), 1);
      });
    },

    read: reads("viewer", (project) => latest(db, project)),
    /**
     * Saves what `make` makes of the cut as the next revision. Refuses when `revision` is not the latest. `before`
     * gives an older revision. Wait for nothing else in `make`: other changes to the project wait for it.
     */
    edit: changes(
      "editor",
      async (
        sql,
        project,
        actor,
        revision: number,
        make: (now: Video, before: (revision: number) => Promise<Video>) => Cut | Promise<Cut>,
      ) => {
        const now = await latest(sql, project);
        if (now.revision !== revision) throw changed();
        const next = {
          ...(await make(now, (older) => past(sql, project, older))),
          id: project.id,
          revision: revision + 1,
          updated: new Date().toISOString(),
        };
        const parsed = video.safeParse(next);
        if (!parsed.success) invalid("Check the sequence length and clip settings.");
        const v = parsed.data;
        validateCut(v, await assetsOf(sql, project));
        await sql.run("UPDATE projects SET title=$1,search=$2,revision=$3,updated=$4,data=$5 WHERE id=$6", [
          v.title,
          folded(v.title),
          v.revision,
          v.updated,
          JSON.stringify(v),
          v.id,
        ]);
        await files.remove(sql, exportsOf(v.id));
        return keepVersion(sql, actor, v);
      },
    ),
    history: reads("viewer", async ({ id }) => {
      const found = await db.all(
        "SELECT revision,author,updated FROM versions WHERE project=$1 ORDER BY revision DESC LIMIT 100",
        [id],
      );
      return found.map((row) => savedVersion.parse(row));
    }),
    past: reads("viewer", (project, revision: number) => past(db, project, revision)),

    shares: reads("viewer", (project) => sharesOf(db, project)),
    share: changes("owner", async (sql, { id }, _actor, { principal, role }: Share) => {
      await sql.run(
        `INSERT INTO shares(project,principal,role) VALUES($1,$2,$3)
    ON CONFLICT(project,principal) DO UPDATE SET role=excluded.role`,
        [id, principal, role],
      );
    }),
    unshare: changes("owner", async (sql, { id }, _actor, principal: Principal) => {
      await sql.run("DELETE FROM shares WHERE project=$1 AND principal=$2", [id, principal]);
    }),

    notes: reads("viewer", async ({ id }) => {
      const found = await db.all(
        `SELECT id,revision,at,author,body,created,resolved::integer FROM notes WHERE project=$1
    ORDER BY created DESC,number DESC LIMIT 200`,
        [id],
      );
      return found.map((row) => comment.parse(row));
    }),
    comment: changes(
      "commenter",
      async (sql, project, actor, revision: number, at: number, body: string, key?: string) => {
        const { id } = project;
        const note = randomUUID();
        const { result } = await once(
          sql,
          actor,
          { action: "comment", key, input: { id, rev: revision, at, body }, project: id, result: note },
          async () => {
            const v = await latest(sql, project);
            if (v.revision !== revision) throw changed();
            if (at > duration(v) + 0.001) invalid("Place the comment inside the timeline.");
            await sql.run(
              `INSERT INTO notes(project,id,revision,at,author,body,created,resolved)
    VALUES($1,$2,$3,$4,$5,$6,$7,false)`,
              [id, note, revision, at, by(actor), body, new Date().toISOString()],
            );
            return revision;
          },
        );
        const row = await sql.one("SELECT id,revision,at,body,author FROM notes WHERE project=$1 AND id=$2", [
          id,
          result,
        ]);
        if (!row) throw missing();
        return comment.parse(row);
      },
    ),
    resolve: changes("editor", async (sql, { id }, _actor, note: string, resolved: boolean) => {
      const found = await sql.run("UPDATE notes SET resolved=$1 WHERE project=$2 AND id=$3", [
        resolved,
        id,
        note,
      ]);
      if (!found) throw missing();
      return { id: note, resolved };
    }),

    assets: reads("viewer", (project) => assetsOf(db, project)),
    asset: reads("viewer", async ({ id }, asset: string) => {
      const bytes = videoId.safeParse(asset).success && (await files.read(db, mediaKey(id, asset)));
      if (!bytes) throw missing();
      return bytes;
    }),
    async add(actor: Actor, id: string, meta: Media, bytes: Uint8Array, key?: string) {
      await access(db, actor, id, "editor"); // Before its file goes anywhere.
      const file = { id, name: meta.name, type: meta.type, file: digest(bytes) };
      const upload = await files.upload(bytes);
      return change(actor, id, "editor", async (sql, project) => {
        const { result } = await once(
          sql,
          actor,
          { action: "upload", key, input: file, project: id, result: meta.id },
          async () => {
            const total = (await assetsOf(sql, project)).reduce((sum, m) => sum + m.bytes, bytes.length);
            if (total > MEDIA_LIMIT) invalid("Project media limit is 256 MiB.");
            await sql.run("INSERT INTO assets(id,project,meta) VALUES($1,$2,$3)", [
              meta.id,
              id,
              JSON.stringify(meta),
            ]);
            await upload.save(sql, mediaKey(id, meta.id));
            return (await latest(sql, project)).revision;
          },
        );
        const kept = (await assetsOf(sql, project)).find((m) => m.id === result);
        if (!kept) throw missing();
        return kept;
      });
    },

    /** Takes the one encoder for five minutes. `renew` keeps it, and `save` or `fail` gives it back. */
    begin: changes(
      "editor",
      async (sql, project, actor, revision: number, now: number = Date.now()): Promise<Lease> => {
        if ((await latest(sql, project)).revision !== revision) throw changed();
        await expire(sql, now);
        const job = randomUUID();
        const isFree = await sql.run(
          `INSERT INTO jobs(job,project,revision,status,lease,trace,updated) VALUES($1,$2,$3,'rendering',$4,$5,$6)
    ON CONFLICT DO NOTHING`,
          [job, project.id, revision, now + LEASE, actor.trace ?? null, now],
        );
        if (!isFree) throw new Refusal(503, "busy", "Encoder in use. Check render_status.");
        await event(sql, project.id, revision, "render.started", actor.trace);
        return { job, video: project.id, revision, actor };
      },
    ),
    /** One that was slow on its way takes nothing from a later one. */
    async renew({ job }: Lease, now = Date.now()) {
      await db.run(
        "UPDATE jobs SET lease=greatest(lease,$1) WHERE job=$2 AND status='rendering' AND lease>$3",
        [now + LEASE, job, now],
      );
    },
    async fail({ job }: Lease, now = Date.now()) {
      await end(db, "render.failed", now, "job=$3", job);
    },
    /** Refuses a render whose lease ended, whose cut changed or whose person may no longer edit. */
    async save({ job, video, revision, actor }: Lease, bytes: Uint8Array, now?: number) {
      if (!bucket && bytes.length > EXPORT_LIMIT) {
        const reason = "The film is over 200 MB. Make it shorter, or keep files in a bucket (S3_BUCKET).";
        console.error(reason); // `render_status` only says that it failed.
        throw new Refusal(503, "render_failed", reason);
      }
      const upload = await files.upload(bytes);
      const at = now ?? Date.now(); // The upload may take a while.
      await db.transaction(
        async (sql) => {
          const isHeld = await sql.run(
            "UPDATE jobs SET status='ready',updated=$1 WHERE job=$2 AND status='rendering' AND lease>$1",
            [at, job],
          );
          if (!isHeld) throw changed();
          const project = await access(sql, actor, video, "editor");
          if ((await latest(sql, project)).revision !== revision) throw changed();
          await upload.save(sql, exportKey(video, revision));
          await event(sql, video, revision, "render.ready", actor.trace);
        },
        { lock: `video:${video}` },
      );
    },
    job: reads("viewer", async ({ id }, revision: number, now: number = Date.now()) => {
      await expire(db, now);
      const row = await db.one(
        "SELECT job,status FROM jobs WHERE project=$1 AND revision=$2 ORDER BY number DESC LIMIT 1",
        [id, revision],
      );
      return row && rows.job.parse(row);
    }),
    rendered: reads("viewer", async ({ id }, revision: number) =>
      Boolean(await db.one("SELECT 1 FROM files WHERE key=$1", [exportKey(id, revision)])),
    ),
    video: reads("viewer", async ({ id }, revision: number) => {
      const bytes = await files.read(db, exportKey(id, revision));
      if (!bytes) throw missing();
      return bytes;
    }),
  };
}
export type Store = ReturnType<typeof createStore>;
