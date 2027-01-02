/** Slow work that survives a restart, on Effect's stored queue. */
import {
  Cause,
  Clock,
  Context,
  type Duration,
  Effect,
  Fiber,
  Layer,
  References,
  type Schedule,
  Schema,
} from "effect";
import { PersistedQueue } from "effect/persistence";
import { type SqlClient, SqlError } from "effect/sql";
import { closing } from "./closing.ts";
import { Database } from "./database.ts";
import { type DatabaseError, errorOf } from "./errors.ts";
import { holdProcess, quietClock, quietly } from "./quiet.ts";
import { whyOf } from "./why.ts";

/**
 * A step for the list of a product that has jobs. It is the table of `effect/persistence` with times that know their
 * zone, and `told`, which says that somebody heard of a dead job.
 */
export const JOBS_STEP = `
CREATE TABLE agent_jobs (
  sequence bigserial PRIMARY KEY,
  id text COLLATE "C" NOT NULL,
  queue_name text COLLATE "C" NOT NULL,
  element text NOT NULL,
  state text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_failure text,
  visible_at timestamptz NOT NULL,
  acquired_at timestamptz,
  acquired_by uuid,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  told timestamptz
);
CREATE UNIQUE INDEX agent_jobs_id ON agent_jobs (id, queue_name);
CREATE INDEX agent_jobs_next ON agent_jobs (queue_name, visible_at) WHERE state = 'pending';
CREATE INDEX agent_jobs_dead ON agent_jobs (queue_name, sequence) WHERE state = 'failed';
CREATE INDEX agent_jobs_old ON agent_jobs (state, updated_at) WHERE state <> 'pending';
`;

/**
 * One more step, after `JOBS_STEP`. With it, a job remembers the number of the call that stored it, and the log has that
 * number for each try. Without it, and for jobs from before, everything works as it did. Servers of the release before
 * can work on the same table.
 */
export const JOBS_CALL_STEP = "ALTER TABLE agent_jobs ADD COLUMN call text";

/** A worker that died is noticed after this time, and somebody else then takes its job. */
const LEASE_SECONDS = 30;
/** Often enough that a busy process does not lose its jobs. */
const RENEWED = "5 seconds";
/** A note that hangs holds up the jobs that died after it. */
const LONGEST_NOTE = "30 seconds";
/** A process has 8 seconds to end, and the database closes after its jobs. */
const LONGEST_STOP = "5 seconds";

export interface Job<Payload> {
  readonly name: string;
  readonly payload: Schema.ConstraintCodec<Payload, unknown>;
  /** How often it is tried before it is dead. A worker that dies uses up a try. One that is stopped does not. */
  readonly tries: number;
  /** The time between tries. If not given: a second, then twice as long each time, and 5 minutes at most. */
  readonly wait?: Schedule.Schedule<unknown, number> | undefined;
  /** One try that takes longer has failed. */
  readonly longest?: Duration.Input | undefined;
}
/**
 * One kind of slow work. Put IDs into its payload and read the rest when it runs: the payload stays in the database
 * for a month after the job, also when what it was about is erased.
 */
export const job = <Payload>(about: Job<Payload>): Job<Payload> => about;

export interface Offer {
  /** A second offer with the same ID does nothing, also after the job was done, such as `<video>:<revision>`. */
  readonly id: string;
  /** Not before this time has passed, in whole seconds. */
  readonly delay?: Duration.Input | undefined;
  /**
   * The ID may come again once its job is done or dead, such as the ID of an account that is read now and then. An
   * offer while it still waits or runs does nothing, so the job has to read what is there when it runs.
   */
  readonly again?: boolean | undefined;
}
export type State = "waiting" | "running" | "done" | "dead";
export interface DeadJob {
  readonly job: string;
  readonly id: string;
  readonly tries: number;
  readonly at: Date;
  /** The names of the errors and where they came from, without their texts. */
  readonly why: string;
  /** The number of the call that stored it, as Miso Agent Stack and the log have it. Null without one, or without `JOBS_CALL_STEP`. */
  readonly call?: string | null | undefined;
}
export interface Try {
  readonly id: string;
  /** 1 for the first one. */
  readonly number: number;
}
/**
 * Does the work. **It may run twice, also at the same moment**: after a crash, a stop, or a lost connection just when it
 * was done. So look whether the work is done already, and give the ID to other systems as their idempotency key.
 * Never send mail or run an agent here, unless the other side takes the same key only once.
 */
export type Handler<Payload, E, R> = (payload: Payload, run: Try) => Effect.Effect<void, E, R>;
export interface WorkerOptions<Payload, E, R> {
  /** How many run at once in this process. 1 if not given. */
  readonly atOnce?: number | undefined;
  /** Notes in the product that a job is dead. In one transaction with the note that this was told, so it happens once. */
  readonly onDead?: ((payload: Payload, dead: DeadJob) => Effect.Effect<void, E, R>) | undefined;
  /** How long `onDead` may take. 30 seconds if not given. What fails or takes longer is tried again later. */
  readonly longestNote?: Duration.Input | undefined;
}
export interface JobsOptions {
  /** How long the ID of a job that is done is remembered. 30 days if not given. */
  readonly keepDone?: Duration.Input | undefined;
  /** Dead ones stay if this is not given. */
  readonly keepDead?: Duration.Input | undefined;
}

export interface JobsService {
  /** Stores the job. In a transaction, it is there only if the change is saved. */
  readonly offer: <Payload>(
    job: Job<Payload>,
    payload: Payload,
    offer: Offer,
  ) => Effect.Effect<void, DatabaseError>;
  readonly state: <Payload>(
    job: Job<Payload>,
    id: string,
  ) => Effect.Effect<State | undefined, DatabaseError>;
  /** The newest first. */
  readonly dead: (most?: number) => Effect.Effect<DeadJob[], DatabaseError>;
  /** Gives a dead job all its tries again. False if there is none. */
  readonly revive: <Payload>(
    job: Job<Payload>,
    id: string,
  ) => Effect.Effect<boolean, DatabaseError>;
  /** Removes a job with its payload and its ID. One that runs now still ends. */
  readonly forget: <Payload>(
    job: Job<Payload>,
    id: string,
  ) => Effect.Effect<boolean, DatabaseError>;
}

class TryFailed extends Schema.TaggedError<TryFailed, { readonly brand: unique symbol }>()(
  "TryFailed",
  { message: Schema.String },
) {}
const isTryFailed = Schema.is(TryFailed);

const Dead = Schema.Struct({
  job: Schema.String,
  id: Schema.String,
  tries: Schema.Finite,
  at: Schema.Date,
  why: Schema.String,
  call: Schema.NullOr(Schema.String),
});
const deadIn = (hasCall: boolean) =>
  `queue_name AS job, id, attempts AS tries, updated_at AS at, coalesce(last_failure, '') AS why,
   ${hasCall ? "call" : "NULL::text AS call"}`;
/** Whether the product has `JOBS_CALL_STEP`. */
const knowsCalls = (db: Database["Service"]) =>
  db
    .one(
      "SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('agent_jobs') AND attname = 'call' AND NOT attisdropped",
    )
    .pipe(
      Effect.map((row) => row !== undefined),
      Effect.orElseSucceed(() => false),
    );
const CALL = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
/** The number of the call that this code works for. `@miso-agent-stack/product` puts it into the log of the call. */
const callNow = Effect.map(References.CurrentLogAnnotations, ({ trace }) =>
  typeof trace === "string" && CALL.test(trace) ? trace : undefined,
);
const Untold = Schema.Struct({ ...Dead.fields, sequence: Schema.Finite, element: Schema.String });

/** A failure of the queue is always one of the database under it. */
const ofDatabase = (error: PersistedQueue.PersistedQueueError | Schema.SchemaError) => {
  const under =
    error._tag === "PersistedQueueError" && Cause.isCause(error.cause)
      ? Cause.squash(error.cause)
      : error;
  if (!SqlError.isSqlError(under)) return Effect.die(under);
  const known = errorOf(under);
  return known._tag === "QueryFailed" ? Effect.die(known) : Effect.fail(known);
};
const queueOf = <Payload>({ name, payload, tries, wait }: Job<Payload>) =>
  PersistedQueue.make({
    name,
    schema: payload,
    maxAttempts: tries,
    ...(wait && { retrySchedule: wait }),
  });

export class Jobs extends Context.Service<Jobs, JobsService>()(
  "@miso-agent-stack/database/effect/jobs",
) {
  /** Needs `JOBS_STEP` among the steps of the product. */
  static readonly layer = ({ keepDone, keepDead }: JobsOptions = {}): Layer.Layer<
    Jobs | PersistedQueue.PersistedQueueFactory,
    never,
    Database | SqlClient.SqlClient
  > =>
    Layer.effect(
      Jobs,
      Effect.gen(function* () {
        const db = yield* Database;
        const factory = yield* PersistedQueue.PersistedQueueFactory;
        const hasCall = yield* knowsCalls(db);
        const change = (text: string, name: string, id: string) =>
          Effect.map(db.run(text, [name, id]), (count) => count > 0);
        return Jobs.of({
          offer: Effect.fn("Jobs.offer")(function* (job, payload, { id, delay, again }) {
            yield* Effect.annotateCurrentSpan({ job: job.name, id });
            const queue = yield* queueOf(job).pipe(
              Effect.provideService(PersistedQueue.PersistedQueueFactory, factory),
            );
            const offer = queue
              .offer(payload, {
                id,
                delay,
                deduplicate: again ? "untilExecuted" : "untilRemoved",
              })
              .pipe(Effect.catch(ofDatabase));
            const call = hasCall ? yield* callNow : undefined;
            // Only if this made it: a job that was there already belongs to another call. In a transaction `now()` stands still.
            const link = (call: string) =>
              db.run(
                "UPDATE agent_jobs SET call = $3 WHERE queue_name = $1 AND id = $2 AND created_at = now()",
                [job.name, id, call],
              );
            yield* call === undefined ? offer : db.transaction(Effect.andThen(offer, link(call)));
          }),
          state: ({ name }, id) =>
            Effect.map(
              db.one<{ state: State }>(
                `SELECT CASE state WHEN 'completed' THEN 'done' WHEN 'failed' THEN 'dead' ELSE
                   CASE WHEN acquired_at > now() - interval '${LEASE_SECONDS} seconds' THEN 'running' ELSE 'waiting' END
                 END AS state FROM agent_jobs WHERE queue_name = $1 AND id = $2`,
                [name, id],
              ),
              (row) => row?.state,
            ),
          dead: (most = 100) =>
            db
              .rows(Dead)
              .all(
                `SELECT ${deadIn(hasCall)} FROM agent_jobs WHERE state = 'failed' ORDER BY updated_at DESC, sequence DESC LIMIT $1`,
                [most],
              ),
          revive: ({ name }, id) =>
            change(
              `UPDATE agent_jobs SET state = 'pending', attempts = 0, visible_at = now(), updated_at = now(), told = NULL
               WHERE queue_name = $1 AND id = $2 AND state = 'failed'`,
              name,
              id,
            ),
          forget: ({ name }, id) =>
            change("DELETE FROM agent_jobs WHERE queue_name = $1 AND id = $2", name, id),
        });
      }),
    ).pipe(
      Layer.provideMerge(PersistedQueue.layer),
      Layer.provide(
        quietly(
          PersistedQueue.layerCleanup({ timeToLive: keepDone, failedTimeToLive: keepDead }).pipe(
            Layer.provideMerge(
              PersistedQueue.layerStorageSql({
                tableName: "agent_jobs",
                pollInterval: "1 second",
                lockRefreshInterval: RENEWED,
                lockExpiration: `${LEASE_SECONDS} seconds`,
              }),
            ),
          ),
        ),
      ),
    );

  /**
   * Works on one kind of job as long as the layer lives. That alone does not keep a process alive, but a job that is at
   * work does, until its end is saved. Every process that has this layer takes a part of them. When it
   * closes, the jobs that run are interrupted, and run again elsewhere or after the next start.
   */
  static readonly worker = <Payload, E, R, E2 = never, R2 = never>(
    job: Job<Payload>,
    handler: Handler<Payload, E, R>,
    { atOnce = 1, onDead, longestNote = LONGEST_NOTE }: WorkerOptions<Payload, E2, R2> = {},
  ): Layer.Layer<never, never, Jobs | PersistedQueue.PersistedQueueFactory | Database | R | R2> =>
    Layer.effectDiscard(
      Effect.gen(function* () {
        const queue = yield* queueOf(job);
        const db = yield* Database;
        const hasCall = yield* knowsCalls(db);
        /** Without an answer the job runs all the same. The number is only for the log. */
        const callOf = (id: string) =>
          db
            .one<{ call: string | null }>(
              "SELECT call FROM agent_jobs WHERE queue_name = $1 AND id = $2",
              [job.name, id],
            )
            .pipe(
              Effect.map((row) => row?.call ?? undefined),
              Effect.orElseSucceed(() => undefined),
            );
        const attempt = Effect.fnUntraced(function* (
          payload: Payload,
          { id, attempts }: { id: string; attempts: number },
        ) {
          const call = hasCall ? yield* callOf(id) : undefined;
          const work = handler(payload, { id, number: attempts });
          const about = { job: job.name, id, try: attempts, of: job.tries };
          yield* (job.longest === undefined ? work : Effect.timeout(work, job.longest)).pipe(
            Effect.withSpan("Jobs.try", { attributes: { job: job.name, id, try: attempts } }),
            Effect.catchCause((cause) => {
              // A worker that is stopped never comes here. This is work that ended itself this way.
              const message = whyOf(cause);
              return Effect.andThen(
                Effect.logWarning("A try of a job failed", message),
                new TryFailed({ message }),
              );
            }),
            Effect.andThen(call === undefined ? Effect.void : Effect.logInfo("A job did its work")),
            // `call` and not `trace`: a job that stores the next one would hand that on for ever.
            Effect.annotateLogs(call === undefined ? about : { ...about, call }),
          );
        });
        const read = Schema.decodeUnknownEffect(
          Schema.fromJsonString(Schema.toCodecJson(job.payload)),
        );
        /** The first dead job after this place that nobody has heard of. `found` hears of it also when the note then fails. */
        const tell = (after: number, found: (place: number, id: string) => void) =>
          db.transaction(
            Effect.gen(function* () {
              const row = yield* db.rows(Untold).one(
                `SELECT ${deadIn(hasCall)}, sequence, element FROM agent_jobs
                 WHERE queue_name = $1 AND state = 'failed' AND told IS NULL AND sequence > $2
                 ORDER BY sequence LIMIT 1 FOR UPDATE SKIP LOCKED`,
                [job.name, after],
              );
              if (!row) return;
              const { sequence, element, ...dead } = row;
              found(sequence, dead.id);
              yield* db.run("UPDATE agent_jobs SET told = now() WHERE sequence = $1", [sequence]);
              yield* Effect.logError("A job is dead", dead.why).pipe(
                Effect.annotateLogs({
                  ...{ job: job.name, id: dead.id, tries: dead.tries },
                  ...(dead.call && { call: dead.call }),
                }),
              );
              const payload = yield* Effect.option(read(element));
              if (onDead && payload._tag === "Some")
                yield* Effect.timeout(onDead(payload.value, dead), longestNote);
            }),
          );
        // One that cannot be noted stays for the next round, and does not hold up those after it.
        const tellAll = Effect.gen(function* () {
          let place = 0;
          for (let before = -1; before !== place;) {
            before = place;
            const about: Record<string, string> = { job: job.name };
            yield* tell(place, (found, id) => {
              place = found;
              about.id = id;
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("A dead job could not be told of", whyOf(cause)).pipe(
                  Effect.annotateLogs(about),
                ),
              ),
            );
          }
        });
        // Also those whose worker died in their last try.
        const teller = Effect.forever(Effect.andThen(tellAll, Effect.sleep(RENEWED)));
        // From the moment that there is a job until its end is saved.
        const take = Effect.suspend(() => {
          let letGo = () => {};
          return queue
            .take((payload, about) => {
              letGo();
              letGo = holdProcess();
              return attempt(payload, about);
            })
            .pipe(Effect.ensuring(Effect.sync(() => letGo())));
        });
        const worker = take.pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.sleep("1 second");
            if (cause.reasons.some((each) => Cause.isFailReason(each) && isTryFailed(each.error)))
              return tellAll;
            return Effect.logWarning("A worker lost the database for a moment", whyOf(cause)).pipe(
              Effect.annotateLogs({ job: job.name }),
              Effect.andThen(Effect.sleep("1 second")),
            );
          }),
          Effect.forever,
        );
        const clock = yield* quietClock;
        const all = yield* Effect.forEach(
          [teller, ...Array.from({ length: atOnce }, () => worker)],
          (each) => Effect.forkDetach(Effect.provideService(each, Clock.Clock, clock)),
          { concurrency: 1 },
        );
        yield* Effect.addFinalizer(() =>
          closing(
            `the jobs ${job.name}`,
            Effect.timeoutOption(Fiber.interruptAll(all), LONGEST_STOP),
          ).pipe(
            Effect.flatMap((done) =>
              done._tag === "Some"
                ? Effect.void
                : Effect.logWarning("A job did not stop in time. It runs again later.").pipe(
                    Effect.annotateLogs({ job: job.name }),
                  ),
            ),
          ),
        );
      }),
    );
}
