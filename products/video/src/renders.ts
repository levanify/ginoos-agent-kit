/** The one encoder: who has it, for which revision, and what became of it. */
import {
  Database,
  type DatabaseError,
  Files,
  Jobs,
  job,
  type StorageUnavailable,
} from "@agent-kit/database/effect";
import { newId, type Refusal, sayRefusal } from "@agent-kit/product/effect";
import { Clock, Context, Duration, Effect, Layer, Schema } from "effect";
import { Reach, reachOf } from "./actor.ts";
import { revision, videoId } from "./cut.ts";
import { changed, EncoderBusy, RenderFailed, type RevisionChanged } from "./errors.ts";
import { missing, Projects, type Refused } from "./projects.ts";
import { exportKey } from "./schema.ts";

/** No film of three minutes takes as long. */
const LONGEST = Duration.hours(12);
/**
 * How long a render has the encoder. Its worker renews that while it works. The queue finds out sooner that a server is
 * gone, but versions up to 0.4.0 know only this rule, and one of them can use the same database.
 */
const LEASE = Duration.toMillis("5 minutes");

/** The right to render one revision, for whoever began it. Only `begin` makes one. */
export const Task = Schema.Struct({ job: videoId, video: videoId, revision, who: Reach });
export type Task = typeof Task.Type;
/** Tried once: whoever wants the film sees that it failed, and starts it again. */
export const Render = job({ name: "render", payload: Task, tries: 1, longest: LONGEST });
export const renderId = ({ video, revision }: Pick<Task, "video" | "revision">) =>
  `${video}:${revision}`;

const Status = Schema.Literals(["rendering", "ready", "failed"]);
const Last = Schema.Struct({ job: Schema.String, status: Status });
/** What whoever waits for the film hears, perhaps from another server. */
const Problem = Schema.Struct({
  status: Schema.Finite,
  code: Schema.String,
  message: Schema.String,
});
export const Outcome = Schema.Struct({
  status: Status,
  bytes: Schema.NullOr(Schema.Number),
  /** Null for a mistake of ours, which is in the log. */
  problem: Schema.NullOr(Schema.fromJsonString(Problem)),
});
type Stale = Refused | RevisionChanged;

export class Renders extends Context.Service<
  Renders,
  {
    /** Takes the encoder and stores the job. `finish` or `fail` gives it back. */
    readonly begin: (
      who: Reach,
      id: string,
      revision: number,
    ) => Effect.Effect<Task, Stale | EncoderBusy>;
    /** Keeps the encoder for five more minutes. False if it no longer belongs to this one. */
    readonly keep: (task: Pick<Task, "job">) => Effect.Effect<boolean, DatabaseError>;
    /** Refuses a render that ended already, whose cut changed or whose person may no longer edit. */
    readonly finish: (
      task: Task,
      bytes: Uint8Array,
    ) => Effect.Effect<void, Stale | RenderFailed | StorageUnavailable>;
    /** Without a reason, it was a mistake of ours. */
    readonly fail: (
      task: Pick<Task, "job">,
      why: Refusal | null,
    ) => Effect.Effect<void, DatabaseError>;
    readonly outcome: (task: Task) => Effect.Effect<typeof Outcome.Type, Refused>;
    readonly last: (
      who: Reach,
      id: string,
      revision: number,
    ) => Effect.Effect<typeof Last.Type | undefined, Refused>;
    readonly isReady: (who: Reach, id: string, revision: number) => Effect.Effect<boolean, Refused>;
    readonly film: (
      who: Reach,
      id: string,
      revision: number,
    ) => Effect.Effect<Uint8Array, Refused | StorageUnavailable>;
  }
>()("video/Renders") {
  static readonly layer = Layer.effect(
    Renders,
    Effect.gen(function* () {
      const db = yield* Database;
      const files = yield* Files;
      const jobs = yield* Jobs;
      const projects = yield* Projects;

      /** Ends the renders that `which` finds and notes that, in one statement. */
      const end = Effect.fnUntraced(function* (
        kind: "render.failed" | "render.expired",
        which: string,
        value: string | number,
        problem: string | null = null,
      ) {
        yield* db.run(
          `WITH ended AS (UPDATE jobs SET status='failed',updated=$1,problem=$4 WHERE status='rendering' AND ${which}
    RETURNING project,revision,trace)
    INSERT INTO events(id,project,revision,kind,trace,at)
    SELECT gen_random_uuid(),project,revision,$2::text,trace,$1 FROM ended`,
          [yield* Clock.currentTimeMillis, kind, value, problem],
        );
      });
      /** Frees the encoder from workers that nobody heard of again. */
      const expire = Effect.flatMap(Clock.currentTimeMillis, (now) =>
        end("render.expired", "lease<=$3", now),
      );
      const current = Effect.fnUntraced(function* ({ who, video, revision }: Omit<Task, "job">) {
        const project = yield* projects.open(who, video, "editor");
        if ((yield* projects.latest(project)).revision !== revision) return yield* changed();
      });

      return Renders.of({
        begin: Effect.fn("Renders.begin")((who, id, revision) =>
          projects.change(who, id, "editor", (project) =>
            Effect.gen(function* () {
              if ((yield* projects.latest(project)).revision !== revision) return yield* changed();
              yield* expire;
              const now = yield* Clock.currentTimeMillis;
              const task = { job: yield* newId, video: id, revision, who: reachOf(who) };
              const isFree = yield* db.run(
                `INSERT INTO jobs(job,project,revision,status,lease,trace,updated) VALUES($1,$2,$3,'rendering',$4,$5,$6)
    ON CONFLICT DO NOTHING`,
                [task.job, id, revision, now + LEASE, who.trace, now],
              );
              if (!isFree)
                return yield* new EncoderBusy({ message: "Encoder in use. Check render_status." });
              yield* projects.event({
                project: id,
                revision,
                kind: "render.started",
                trace: who.trace,
              });
              // One that was stopped still waits under this ID, and this one would be taken for the same.
              yield* jobs.forget(Render, renderId(task));
              yield* jobs.offer(Render, task, { id: renderId(task) });
              return task;
            }),
          ),
        ),
        keep: Effect.fnUntraced(function* ({ job }) {
          const now = yield* Clock.currentTimeMillis;
          const kept = yield* db.run(
            "UPDATE jobs SET lease=greatest(lease,$1) WHERE job=$2 AND status='rendering' AND lease>$3",
            [now + LEASE, job, now],
          );
          return kept > 0;
        }),
        finish: Effect.fn("Renders.finish")(function* (task, bytes) {
          const { job, video, revision, who } = task;
          const upload = yield* files.upload(bytes).pipe(
            Effect.catchTag("FileTooLarge", () => {
              const message =
                "The film is over 200 MB. Make it shorter, or keep files in a bucket (S3_BUCKET).";
              // `render_status` only says that it failed.
              return Effect.andThen(Effect.logError(message), new RenderFailed({ message }));
            }),
          );
          const now = yield* Clock.currentTimeMillis; // The upload may take a while.
          yield* db.transaction(
            Effect.gen(function* () {
              const isHeld = yield* db.run(
                `UPDATE jobs SET status='ready',updated=$1,bytes=$3
    WHERE job=$2 AND status='rendering' AND lease>$1`,
                [now, job, bytes.length],
              );
              if (!isHeld) return yield* changed();
              yield* current(task);
              yield* upload.save(exportKey(video, revision));
              yield* projects.event({
                project: video,
                revision,
                kind: "render.ready",
                trace: who.trace,
              });
            }),
            { lock: `video:${video}` },
          );
        }),
        fail: ({ job }, why) => {
          const problem = why && { status: why.status, code: why.code, message: sayRefusal(why) };
          return end("render.failed", "job=$3", job, problem && JSON.stringify(problem));
        },
        outcome: Effect.fn("Renders.outcome")(function* ({ job }) {
          yield* expire;
          const row = yield* db
            .rows(Outcome)
            .one("SELECT status,bytes,problem FROM jobs WHERE job=$1", [job]);
          return row ?? (yield* missing());
        }),
        last: Effect.fn("Renders.last")(function* (who, id, revision) {
          yield* projects.open(who, id);
          yield* expire;
          return yield* db
            .rows(Last)
            .one(
              "SELECT job,status FROM jobs WHERE project=$1 AND revision=$2 ORDER BY number DESC LIMIT 1",
              [...[id, revision]],
            );
        }),
        isReady: Effect.fn("Renders.isReady")(function* (who, id, revision) {
          yield* projects.open(who, id);
          return Boolean(
            yield* db.one("SELECT 1 FROM files WHERE key=$1", [exportKey(id, revision)]),
          );
        }),
        film: Effect.fn("Renders.film")(function* (who, id, revision) {
          yield* projects.open(who, id);
          return (yield* files.read(exportKey(id, revision))) ?? (yield* missing());
        }),
      });
    }),
  );
}
