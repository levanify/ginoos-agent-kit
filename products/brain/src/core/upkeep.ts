/** Upkeep in the background: brains with something new are tended to, one at a time. Their files are read beside that, one brain at a time too. */
import { Database, repeating } from "@agent-kit/database/effect";
import { Cause, Effect, FiberHandle, Scope } from "effect";
import { systemCaller } from "./access.js";
import { brainFor, type Models } from "./brain.js";
import { unembedded } from "./embed.js";
import { atMost } from "./together.js";

const EVERY = "30 seconds";
/** Feeding comes in bursts. Waiting for a pause lets small sources share one call. */
const QUIET_SECONDS = 45;
const LONGEST_MINUTES = 10;
/** For one brain in one round. A parser may need an hour for a file. */
const LONGEST = "2 hours";

/** `facts` and `labels`: which of the two this server can make. Each brain says which it wants. `embedder`: the name of the model that search by meaning uses. */
export const due = Effect.fn("worker.due")(function* ({
  facts = true,
  labels = true,
  embedder = null,
}: { facts?: boolean; labels?: boolean; embedder?: string | null } = {}) {
  const db = yield* Database;
  // Looking for skills reads many sources, so it happens at most once a day.
  return yield* db.all<{ id: string; skills: boolean }>(
    `select b.id, not exists (select 1 from audit a where a.brain_id = b.id and a.action = 'skills_sought' and a.at > now() - interval '1 day') as skills
       from brains b left join lateral (
         select s.fed_at from sources s where s.brain_id = b.id and s.replaced_by is null and (case when s.to_screen or s.to_read then s.reading_until is null or s.reading_until < now()
           else ($1 and b.facts and s.organised_at is null) or ($2 and b.labels and s.labelled_at is null) end)
         union all
         select s.fed_at from passages p join sources s on s.brain_id = p.brain_id and s.id = p.source_id where $3::text is not null and p.brain_id = b.id and ${unembedded("p", "$3")}
       ) s on true
      where (b.lease_until is null or b.lease_until < now()) and (b.retry_at is null or b.retry_at < now())
      group by b.id having max(s.fed_at) < now() - make_interval(secs => ${QUIET_SECONDS}) or min(s.fed_at) < now() - make_interval(mins => ${LONGEST_MINUTES})
        or exists (select 1 from claims c where c.brain_id = b.id and c.status = 'current' and c.valid_until <= now())
      order by min(s.fed_at)`,
    [facts, labels, embedder],
  );
});

type Due = Effect.Success<ReturnType<typeof due>>[number];
type Log = (message: string) => Effect.Effect<void>;
const brainOf = (models: Models, { id }: Due) =>
  Effect.map(systemCaller(id), (caller) => brainFor(models, caller));
const readFiles = Effect.fn("worker.readFiles")(function* (models: Models, one: Due, log: Log) {
  const { id } = one;
  const { read, notRead } = yield* (yield* brainOf(models, one)).readFiles;
  if (read) yield* log(`${id}: read ${read} files`);
  if (notRead) yield* log(`${id}: files are waiting for the document parser: ${notRead}`);
});
const tendOne = Effect.fn("worker.tendOne")(function* (models: Models, one: Due, log: Log) {
  const { id, skills } = one;
  const r = yield* (yield* brainOf(models, one)).tend({ skills, files: false });
  if (r.labelled?.sources) yield* log(`${id}: labelled ${r.labelled.sources} sources`);
  if (r.organised)
    yield* log(
      `${id}: organised ${r.organised.sources} sources into ${r.organised.claims} claims${r.skillsProposed ? `, proposed ${r.skillsProposed} skills` : ""}`,
    );
});
/** What went wrong with one brain, or once, is said and holds up nothing else. */
const saying = <E, R>(
  work: Effect.Effect<unknown, E, R>,
  say: (why: string) => Effect.Effect<void>,
) =>
  work.pipe(
    Effect.tapCause((cause) => {
      if (Cause.hasInterrupts(cause)) return Effect.void;
      const why = Cause.squash(cause);
      return say(why instanceof Error ? why.message : String(why));
    }),
    Effect.ignoreCause({ log: "Debug" }),
  );

/** One brain after the other, in the order in which they came. More can come while it works, each once. */
const line = Effect.fnUntraced(function* <E, R>(
  work: (one: Due) => Effect.Effect<void, E, R>,
  log: Log,
) {
  const waiting = new Map<string, Due>();
  const working = yield* FiberHandle.make();
  const all = Effect.gen(function* () {
    for (const [id, one] of waiting) {
      // Whatever never answers holds up the others for only so long. What was saved until then stays, and the next round goes on from there.
      yield* saying(
        atMost(LONGEST, work(one), () =>
          log(`${id}: it took longer than ${LONGEST}, and goes on in the next round`),
        ),
        (why) => log(`${id}: ${why}`),
      );
      waiting.delete(id);
    }
  });
  return (more: readonly Due[]) => {
    for (const one of more) if (!waiting.has(one.id)) waiting.set(one.id, one);
    return FiberHandle.run(working, all, { onlyIfMissing: true });
  };
});

/** Goes on until it is interrupted. That also ends what a model is asked at that moment: hosts kill what does not stop soon. */
export const upkeep = Effect.fn("worker.upkeep")(function* (
  models: Models,
  log: Log = Effect.logInfo,
) {
  if (!models.organiser && !models.labeller && !models.embedder && !models.parser && !models.files)
    return;
  const rounds = Effect.gen(function* () {
    // A file store or a parser that is slow or silent holds up files, and nothing else.
    const [files, others] = [
      yield* line((one) => readFiles(models, one, log), log),
      yield* line((one) => tendOne(models, one, log), log),
    ];
    const look = Effect.gen(function* () {
      const waiting = yield* due({
        facts: !!models.organiser,
        labels: !!(models.labeller ?? models.organiser),
        embedder: models.embedder?.name ?? null,
      });
      yield* files(waiting);
      yield* others(waiting);
    });
    yield* repeating(
      "Looking for brains with something new",
      { every: EVERY, longest: "1 minute" },
      saying(look, log),
    );
    // `repeating` does not keep a program alive, and some programs do nothing else.
    return yield* Effect.andThen(Effect.sleep("36500 days"), Effect.never);
  });
  // All of it ends at the same time, because what came back gets a moment to be saved.
  return yield* Effect.acquireUseRelease(
    Scope.make("parallel"),
    (scope) => Scope.provide(rounds, scope),
    Scope.close,
  );
});
