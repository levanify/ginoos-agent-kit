/** What everything about a project begins with: who may open it, and what is there now. */
import { ROLES, type Role } from "@agent-access/client";
import { Principal, Role as RoleSchema } from "@agent-access/client/effect";
import { Database, type DatabaseError } from "@agent-kit/database/effect";
import { newId } from "@agent-kit/product/effect";
import { Clock, Context, Effect, Layer, Schema } from "effect";
import { type Reach, reachesOwn } from "./actor.ts";
import { type Media, media, type Video, video, videoId } from "./cut.ts";
import { NotAllowed, NotFound } from "./errors.ts";

/** A project that somebody may open in this role. Only `open` makes one. */
export interface Project {
  readonly id: string;
  readonly organization: string | null;
  readonly role: Role;
}
export const Share = Schema.Struct({ principal: Principal, role: RoleSchema });
export type Share = typeof Share.Type;
export type Refused = NotFound | NotAllowed | DatabaseError;

export const missing = () => new NotFound({ message: "Video or asset unavailable." });
export const denied = () => new NotAllowed({ message: "This action needs a higher project role." });

const Owned = Schema.Struct({ organization: Schema.NullOr(Schema.String), owner: Schema.String });
/** JSON in text, which keeps it exactly as it was written. */
const Cut = Schema.Struct({ data: Schema.fromJsonString(video) });
const Asset = Schema.Struct({ meta: Schema.fromJsonString(media) });
const isId = Schema.is(videoId);
/** As `roleFrom` of Agent Access without public shares. That one takes names too, which a waiting render does not keep. */
const roleOf = (shares: readonly Share[], { principals }: Reach): Role | null =>
  ROLES.findLast((role) =>
    shares.some((share) => share.role === role && principals.includes(share.principal)),
  ) ?? null;

export class Projects extends Context.Service<
  Projects,
  {
    readonly open: (who: Reach, id: string, least?: Role) => Effect.Effect<Project, Refused>;
    /**
     * What needs `least` and writes. All of it is saved, or nothing. Changes to one project happen one after the other,
     * so what `work` reads of it stays true until it has written.
     */
    readonly change: <A, E, R>(
      who: Reach,
      id: string,
      least: Role,
      work: (project: Project) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | Refused, R>;
    readonly shares: (
      project: Pick<Project, "id">,
    ) => Effect.Effect<readonly Share[], DatabaseError>;
    readonly latest: (project: Project) => Effect.Effect<Video, NotFound | DatabaseError>;
    readonly past: (
      project: Project,
      revision: number,
    ) => Effect.Effect<Video, NotFound | DatabaseError>;
    readonly assets: (project: Project) => Effect.Effect<readonly Media[], DatabaseError>;
    /** Notes what happened, for people who look after the server. */
    readonly event: (about: {
      readonly project: string;
      readonly revision: number;
      readonly kind: string;
      readonly trace: string | null;
    }) => Effect.Effect<void, DatabaseError>;
  }
>()("video/Projects") {
  static readonly layer = Layer.effect(
    Projects,
    Effect.gen(function* () {
      const db = yield* Database;
      const shares = ({ id }: Pick<Project, "id">) =>
        db
          .rows(Share)
          .all("SELECT principal,role FROM shares WHERE project=$1 ORDER BY principal", [id]);
      const open = Effect.fn("Projects.open")(function* (
        who: Reach,
        id: string,
        least: Role = "viewer",
      ) {
        if (!isId(id)) return yield* missing();
        const row = yield* db
          .rows(Owned)
          .one("SELECT organization,owner FROM projects WHERE id=$1", [id]);
        if (!row) return yield* missing();
        const { organization, owner } = row;
        const isOwn = reachesOwn(who) && who.person.id === owner;
        const role: Role | null =
          organization === null ? (isOwn ? "owner" : null) : roleOf(yield* shares({ id }), who);
        if (!role) return yield* missing();
        if (ROLES.indexOf(role) < ROLES.indexOf(least)) return yield* denied();
        return { id, organization, role };
      });
      const cuts = db.rows(Cut);
      const found = (row: { readonly data: Video } | undefined) =>
        row ? Effect.succeed(row.data) : Effect.fail(missing());
      return Projects.of({
        open,
        shares,
        change: (who, id, least, work) =>
          db.transaction(Effect.flatMap(open(who, id, least), work), { lock: `video:${id}` }),
        latest: ({ id }) =>
          Effect.flatMap(cuts.one("SELECT data FROM projects WHERE id=$1", [id]), found),
        past: ({ id }, revision) =>
          Effect.flatMap(
            cuts.one("SELECT data FROM versions WHERE project=$1 AND revision=$2", [id, revision]),
            found,
          ),
        assets: ({ id }) =>
          Effect.map(
            db.rows(Asset).all("SELECT meta FROM assets WHERE project=$1 ORDER BY number", [id]),
            (rows) => rows.map(({ meta }) => meta),
          ),
        event: Effect.fn("Projects.event")(function* ({ project, revision, kind, trace }) {
          yield* db.run(
            "INSERT INTO events(id,project,revision,kind,trace,at) VALUES($1,$2,$3,$4,$5,$6)",
            [...[yield* newId, project, revision, kind, trace], yield* Clock.currentTimeMillis],
          );
        }),
      });
    }),
  );
}
