// Syncs that no request asked for. The account itself says when it was synced last, and the claim on it keeps two
// servers apart, so nothing else has to be stored: what a stop interrupts is due again at the next start.
import { People } from "@agent-access/client/effect";
import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  FiberMap,
  FiberSet,
  Layer,
  Predicate,
  Result,
} from "effect";
import { isDue, type Who, whoIs } from "./accounts.ts";
import { saidIn } from "./failures.ts";
import type { AccountId } from "./inputs.ts";
import { Mailboxes } from "./mailbox.ts";
import { repeating, Store } from "./store.ts";
import type { Local } from "./stored.ts";

/** Even a first sync of a large mailbox is done by then, and if not, the next one goes on where it stopped. */
const longestSync = "30 minutes";

export class Background extends Context.Service<Background>()("agent-mail/Background", {
  make: Effect.fnUntraced(function* (identity: People["Service"]["identity"]) {
    const store = yield* Store,
      mailboxes = yield* Mailboxes;
    const syncs = yield* FiberSet.make(),
      waiting = yield* FiberMap.make<AccountId>();
    /**
     * What a person can be told, and that a provider did not answer, stands at the account. Of all else the log has the
     * name only, because the words of a mistake of ours could quote mail.
     */
    const ended = Effect.fnUntraced(function* (account: AccountId, cause: Cause.Cause<unknown>) {
      const error = Cause.squash(cause),
        name = Predicate.hasProperty(error, "_tag")
          ? error._tag
          : error instanceof Error
            ? error.name
            : "Unknown";
      if (!saidIn(error) && name !== "Unreachable")
        yield* Effect.logError("A sync broke off", name).pipe(Effect.annotateLogs({ account }));
    });
    /** Work with one account that holds up no other, however it ends. The next look tries again. */
    const apart = <A, E, R>(id: AccountId, work: Effect.Effect<A, E, R>) =>
      Effect.flatMap(Effect.exit(Effect.timeout(work, longestSync)), (exit) =>
        Exit.isSuccess(exit) ? Effect.void : ended(id, exit.cause),
      );
    const sync = Effect.fn("Background.sync")(
      (who: Who, id: AccountId, isWanted: (a: Local, now: number) => boolean) =>
        mailboxes.alone(who, id, (a) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            isWanted(a, now) ? Effect.asVoid(mailboxes.sync(a)) : Effect.void,
          ),
        ),
      (work, _who, id) => apart(id, work),
    );
    /** Asks first whether the owner of the account may still use it. */
    const allowed = Effect.fn("Background.allowed")(
      function* (a: Local, isWanted: typeof isDue) {
        // A directory outage must not authorize a sync. The next look repairs what was missed.
        const found = yield* Effect.result(identity(a.owner));
        if (Result.isSuccess(found) && found.success)
          yield* sync(whoIs(found.success), a.id, isWanted);
      },
      (work, a) => apart(a.id, work),
    );
    const always = () => true;
    /** Those that are due. Another server may be faster, so each looks again once it has the account. */
    const due = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const found: Local[] = [];
      for (const a of yield* store.everyAccount)
        if (isDue(a, now) && !(yield* mailboxes.isBusy(a.id))) found.push(a);
      return found;
    });
    return {
      /** Begins a sync, and does not wait for it. */
      begin: (who: Who, id: AccountId) => Effect.asVoid(FiberSet.run(syncs, sync(who, id, always))),
      /** After a notification of the provider. Several within a second are one sync. */
      wake: (a: Local) =>
        Effect.asVoid(
          FiberMap.run(
            waiting,
            a.id,
            Effect.delay(FiberSet.run(syncs, allowed(a, always)), "1 second"),
            {
              onlyIfMissing: true,
            },
          ),
        ),
      /** Syncs all that are due. */
      poll: Effect.flatMap(due, (all) =>
        Effect.forEach(all, (a) => allowed(a, isDue), { concurrency: "unbounded", discard: true }),
      ).pipe(Effect.withSpan("Background.poll")),
      /** Begins a sync of all that are due, and does not wait for them, so that a slow provider holds up no other. */
      look: Effect.flatMap(due, (all) =>
        Effect.forEach(all, (a) => FiberSet.run(syncs, allowed(a, isDue)), {
          concurrency: 1,
          discard: true,
        }),
      ).pipe(Effect.withSpan("Background.look")),
      /** Until nothing runs that somebody began. */
      idle: FiberSet.awaitEmpty(syncs),
    };
  }),
}) {
  static readonly layer = Layer.effect(
    Background,
    Effect.flatMap(People, ({ identity }) => Background.make(identity)),
  );
  /** Nobody has an account at a server with sample mail. */
  static readonly ofSamples = Layer.effect(
    Background,
    Background.make(() => Effect.succeed(null)),
  );
}
/** Looks every minute. One that fails, because the database is away for a moment, is made up for by the next. */
export const clock = Layer.effectDiscard(
  Effect.flatMap(Background, ({ look }) =>
    repeating("Looking for new mail", { every: "1 minute", longest: "1 minute" }, look),
  ),
);
