/** Projects as people and agents work on them: cuts, versions, shares, notes and media. */
import { createHash } from "node:crypto";
import type { Principal, Role } from "@agent-access/client";
import type { AccessRefused, Check } from "@agent-access/client/effect";
import {
  Database,
  type DatabaseError,
  Files,
  once,
  type StorageUnavailable,
} from "@agent-kit/database/effect";
import { newId } from "@agent-kit/product/effect";
import { Context, DateTime, Effect, Layer, Schema } from "effect";
import { type ActorShape, nameOf, type Reach, reachesOwn } from "./actor.ts";
import {
  type Cut,
  comment,
  type Media,
  type Note,
  type SavedVersion,
  type Summary,
  savedVersion,
  summary,
  type Video,
  video,
  videoId,
} from "./cut.ts";
import { changed, Invalid, type RevisionChanged } from "./errors.ts";
import { denied, missing, type Project, Projects, type Refused, type Share } from "./projects.ts";
import { exportsOf, folded, mediaKey } from "./schema.ts";
import { duration, fits } from "./timeline.ts";

type Saved = Refused | Invalid;
type Kept = Saved | StorageUnavailable;
/** What happens once for each key. `result` is the ID of what it makes in that project. */
interface Once {
  readonly action: "create" | "comment" | "upload";
  readonly key: string | undefined;
  readonly input: unknown;
  readonly project: string;
  readonly result: string;
}

const MEDIA_LIMIT = 256 * 1024 * 1024;
const Receipt = Schema.Struct({
  hash: Schema.String,
  project: Schema.String,
  result: Schema.String,
});
const isId = Schema.is(videoId);
const digest = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");
const now = Effect.map(DateTime.now, DateTime.formatIso);
/** What `make` gave may still be too long or empty. */
const checked = (cut: unknown) =>
  Schema.decodeUnknownEffect(video)(cut).pipe(
    Effect.mapError(() => new Invalid({ message: "Check the sequence length and clip settings." })),
  );

export class Store extends Context.Service<
  Store,
  {
    readonly access: (who: Reach, id: string, least?: Role) => Effect.Effect<Project, Refused>;
    /** The 30 projects changed last that they may open. */
    readonly list: (who: Reach, search: string) => Effect.Effect<readonly Summary[], DatabaseError>;
    readonly create: (who: ActorShape, input: Cut, key?: string) => Effect.Effect<Video, Saved>;
    readonly read: (who: Reach, id: string) => Effect.Effect<Video, Refused>;
    /**
     * Saves what `make` makes of the cut as the next revision. Refuses when `revision` is not the latest. `before`
     * gives an older revision. Wait for nothing else in `make`: other changes to the project wait for it.
     */
    readonly edit: <E>(
      who: ActorShape,
      id: string,
      revision: number,
      make: (
        now: Video,
        before: (revision: number) => Effect.Effect<Video, Refused>,
      ) => Effect.Effect<Cut, E>,
    ) => Effect.Effect<Video, E | Saved | RevisionChanged>;
    readonly history: (who: Reach, id: string) => Effect.Effect<readonly SavedVersion[], Refused>;
    readonly past: (who: Reach, id: string, revision: number) => Effect.Effect<Video, Refused>;
    readonly shares: (who: Reach, id: string) => Effect.Effect<readonly Share[], Refused>;
    /** `check` says whether these shares may still be changed, so that no project is left without an owner. */
    readonly share: (
      who: Reach,
      id: string,
      share: Share,
      check?: Check,
    ) => Effect.Effect<void, Refused | AccessRefused>;
    readonly unshare: (
      who: Reach,
      id: string,
      principal: Principal,
      check?: Check,
    ) => Effect.Effect<void, Refused | AccessRefused>;
    readonly notes: (who: Reach, id: string) => Effect.Effect<readonly Note[], Refused>;
    readonly comment: (
      who: ActorShape,
      id: string,
      about: { readonly revision: number; readonly at: number; readonly body: string },
      key?: string,
    ) => Effect.Effect<Note, Saved | RevisionChanged>;
    readonly resolve: (
      who: Reach,
      id: string,
      note: string,
      resolved: boolean,
    ) => Effect.Effect<{ readonly id: string; readonly resolved: boolean }, Refused>;
    readonly assets: (who: Reach, id: string) => Effect.Effect<readonly Media[], Refused>;
    readonly asset: (
      who: Reach,
      id: string,
      asset: string,
    ) => Effect.Effect<Uint8Array, Refused | StorageUnavailable>;
    readonly add: (
      who: ActorShape,
      id: string,
      meta: Media,
      bytes: Uint8Array,
      key?: string,
    ) => Effect.Effect<Media, Kept>;
  }
>()("video/Store") {
  static readonly layer = Layer.effect(
    Store,
    Effect.gen(function* () {
      const db = yield* Database;
      const files = yield* Files;
      const projects = yield* Projects;

      /** What needs `least` and changes nothing. */
      const reads =
        <Input extends unknown[], A, E>(
          least: Role,
          work: (project: Project, ...input: Input) => Effect.Effect<A, E>,
        ) =>
        (who: Reach, id: string, ...input: Input) =>
          Effect.flatMap(projects.open(who, id, least), (project) => work(project, ...input));

      const keepVersion = (who: ActorShape, v: Video) =>
        Effect.as(
          db.run(
            "INSERT INTO versions(project,revision,author,updated,data) VALUES($1,$2,$3,$4,$5)",
            [...[v.id, v.revision, nameOf(who), v.updated, JSON.stringify(v)]],
          ),
          v,
        );
      /**
       * Does something at most once for each key of a connection. A retry gets the first `result` and runs `work` no
       * more. The same key with another input is refused. `work` gives the revision that it was done for.
       */
      const onlyOnce = <E>(
        who: ActorShape,
        { action, key, input, ...made }: Once,
        work: Effect.Effect<number, E>,
      ) => {
        const { person, organization, agent, trace } = who;
        const intent = [person.id, organization ?? "", agent?.id ?? "", action, key ?? ""];
        const done = work.pipe(
          Effect.flatMap((revision) =>
            projects.event({ project: made.project, revision, kind: action, trace }),
          ),
          Effect.as(made),
        );
        const receipts = {
          find: Effect.fnUntraced(function* () {
            const prior = yield* db.rows(Receipt).one(
              `SELECT hash,project,result FROM receipts
     WHERE person=$1 AND organization=$2 AND connection=$3 AND action=$4 AND intent=$5`,
              intent,
            );
            if (!prior) return undefined;
            const { hash, project, result } = prior;
            // Access can have ended since.
            yield* projects.open(who, project, action === "create" ? "editor" : "commenter");
            return { print: hash, answer: { project, result } };
          }),
          keep: (_key: string, { print, answer }: { print: string; answer: typeof made }) =>
            db.run(
              `INSERT INTO receipts(person,organization,connection,action,intent,hash,project,result)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
              [...intent, print, answer.project, answer.result],
            ),
        };
        // The prints that are kept already were made like this.
        const print = key ? digest(JSON.stringify(input)) : "";
        return once({ id: key ? intent : undefined, print, reused: "refuse", receipts }, done).pipe(
          Effect.provideService(Database, db),
          Effect.catchTag("ChangeIdReused", () =>
            Effect.fail(
              new Invalid({
                message: "This operationKey has different input. Check the first result.",
              }),
            ),
          ),
        );
      };

      const changeShares = (
        who: Reach,
        id: string,
        check: Check | undefined,
        write: Effect.Effect<number, DatabaseError>,
      ) =>
        projects.change(who, id, "owner", (project) =>
          Effect.gen(function* () {
            if (check) yield* Effect.fromResult(check(yield* projects.shares(project)));
            yield* write;
          }),
        );

      return Store.of({
        access: projects.open,
        list: Effect.fn("Store.list")(function* (who, search) {
          return yield* db.rows(summary).all(
            `SELECT id,title,revision,updated FROM projects WHERE strpos(search,$1)>0 AND
    ((organization IS NULL AND owner=$2 AND $3::boolean) OR id IN
    (SELECT project FROM shares WHERE principal=ANY($4::text[])))
    ORDER BY updated DESC,number DESC LIMIT 30`,
            [folded(search), who.person.id, reachesOwn(who), [...who.principals]],
          );
        }),
        create: Effect.fn("Store.create")(function* (who, input, key) {
          yield* Effect.fromResult(fits(input, []));
          const v = yield* checked({
            ...input,
            id: yield* newId,
            revision: 1,
            updated: yield* now,
          });
          const { organization, person } = who;
          const owner: Principal = `member:${organization}:${person.id}`;
          if (organization !== null && !who.principals.includes(owner)) return yield* denied();
          const make = Effect.gen(function* () {
            yield* db.run(
              `INSERT INTO projects(id,organization,owner,title,search,revision,updated,data)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
              [
                ...[v.id, organization, person.id, v.title, folded(v.title)],
                ...[v.revision, v.updated, JSON.stringify(v)],
              ],
            );
            if (organization !== null)
              yield* db.run("INSERT INTO shares(project,principal,role) VALUES($1,$2,'owner')", [
                ...[v.id, owner],
              ]);
            yield* keepVersion(who, v);
            return v.revision;
          });
          const intent = { action: "create", key, input, project: v.id, result: v.id } as const;
          return yield* db.transaction(
            Effect.gen(function* () {
              const { project } = yield* onlyOnce(who, intent, make);
              return yield* projects.past(yield* projects.open(who, project, "editor"), 1);
            }),
          );
        }),
        read: reads("viewer", projects.latest),
        edit: Effect.fn("Store.edit")((who, id, revision, make) =>
          projects.change(who, id, "editor", (project) =>
            Effect.gen(function* () {
              const before = yield* projects.latest(project);
              if (before.revision !== revision) return yield* changed();
              const next = yield* make(before, (older) => projects.past(project, older));
              const v = yield* checked({
                ...next,
                ...{ id: project.id, revision: revision + 1, updated: yield* now },
              });
              yield* Effect.fromResult(fits(v, yield* projects.assets(project)));
              yield* db.run(
                "UPDATE projects SET title=$1,search=$2,revision=$3,updated=$4,data=$5 WHERE id=$6",
                [v.title, folded(v.title), v.revision, v.updated, JSON.stringify(v), v.id],
              );
              yield* files.remove(exportsOf(v.id));
              return yield* keepVersion(who, v);
            }),
          ),
        ),
        history: reads("viewer", ({ id }) =>
          db
            .rows(savedVersion)
            .all(
              "SELECT revision,author,updated FROM versions WHERE project=$1 ORDER BY revision DESC LIMIT 100",
              [id],
            ),
        ),
        past: reads("viewer", projects.past),
        shares: reads("viewer", projects.shares),
        share: (who, id, { principal, role }, check) =>
          changeShares(
            ...([who, id, check] as const),
            db.run(
              `INSERT INTO shares(project,principal,role) VALUES($1,$2,$3)
     ON CONFLICT(project,principal) DO UPDATE SET role=excluded.role`,
              [id, principal, role],
            ),
          ),
        unshare: (who, id, principal, check) =>
          changeShares(
            ...([who, id, check] as const),
            db.run("DELETE FROM shares WHERE project=$1 AND principal=$2", [id, principal]),
          ),
        notes: reads("viewer", ({ id }) =>
          db.rows(comment).all(
            `SELECT id,revision,at,author,body,created,resolved::integer FROM notes WHERE project=$1
    ORDER BY created DESC,number DESC LIMIT 200`,
            [id],
          ),
        ),
        comment: Effect.fn("Store.comment")((who, id, { revision, at, body }, key) =>
          projects.change(who, id, "commenter", (project) =>
            Effect.gen(function* () {
              const note = yield* newId;
              const write = Effect.gen(function* () {
                const v = yield* projects.latest(project);
                if (v.revision !== revision) return yield* changed();
                if (at > duration(v) + 0.001)
                  return yield* new Invalid({ message: "Place the comment inside the timeline." });
                yield* db.run(
                  `INSERT INTO notes(project,id,revision,at,author,body,created,resolved)
     VALUES($1,$2,$3,$4,$5,$6,$7,false)`,
                  [id, note, revision, at, nameOf(who), body, yield* now],
                );
                return revision;
              });
              // `rev` is what the kept prints call it.
              const input = { id, rev: revision, at, body };
              const intent = { action: "comment", key, input, project: id, result: note } as const;
              const { result } = yield* onlyOnce(who, intent, write);
              const row = yield* db
                .rows(comment)
                .one("SELECT id,revision,at,body,author FROM notes WHERE project=$1 AND id=$2", [
                  id,
                  result,
                ]);
              return row ?? (yield* missing());
            }),
          ),
        ),
        resolve: (who, id, note, resolved) =>
          projects.change(who, id, "editor", () =>
            Effect.gen(function* () {
              const found = yield* db.run(
                "UPDATE notes SET resolved=$1 WHERE project=$2 AND id=$3",
                [...[resolved, id, note]],
              );
              if (!found) return yield* missing();
              return { id: note, resolved };
            }),
          ),
        assets: reads("viewer", projects.assets),
        asset: reads("viewer", ({ id }, asset: string) =>
          Effect.gen(function* () {
            const bytes = isId(asset) ? yield* files.read(mediaKey(id, asset)) : undefined;
            return bytes ?? (yield* missing());
          }),
        ),
        add: Effect.fn("Store.add")(function* (who, id, meta, bytes, key) {
          yield* projects.open(who, id, "editor"); // Before its file goes anywhere.
          const upload = yield* files
            .upload(bytes)
            .pipe(
              Effect.catchTag("FileTooLarge", () =>
                Effect.fail(new Invalid({ message: "Project media limit is 256 MiB." })),
              ),
            );
          const input = { id, name: meta.name, type: meta.type, file: digest(bytes) };
          const intent = { action: "upload", key, input, project: id, result: meta.id } as const;
          return yield* projects.change(who, id, "editor", (project) =>
            Effect.gen(function* () {
              const write = Effect.gen(function* () {
                const kept = yield* projects.assets(project);
                const total = kept.reduce((sum, m) => sum + m.bytes, bytes.length);
                if (total > MEDIA_LIMIT)
                  return yield* new Invalid({ message: "Project media limit is 256 MiB." });
                yield* db.run("INSERT INTO assets(id,project,meta) VALUES($1,$2,$3)", [
                  ...[meta.id, id, JSON.stringify(meta)],
                ]);
                yield* upload.save(mediaKey(id, meta.id));
                return (yield* projects.latest(project)).revision;
              });
              const { result } = yield* onlyOnce(who, intent, write);
              const kept = (yield* projects.assets(project)).find((m) => m.id === result);
              return kept ?? (yield* missing());
            }),
          );
        }),
      });
    }),
  );
}
