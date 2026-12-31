// Syncs that no request asked for. The account itself says when it was synced last, and the claim on it keeps two
// servers apart, so nothing else has to be stored: what a stop interrupts is due again at the next start.
import { People } from '@agent-access/client/effect'
import { Clock, Console, Context, Effect, FiberMap, FiberSet, Layer, Result, Schedule } from 'effect'
import { isDue, type Who, whoIs } from './accounts.ts'
import type { AccountId } from './inputs.ts'
import { Mailboxes } from './mailbox.ts'
import { Store } from './store.ts'
import type { Local } from './stored.ts'

export class Background extends Context.Service<Background>()('agent-mail/Background', {
  make: Effect.fnUntraced(function* (identity: People['Service']['identity']) {
    const store = yield* Store,
      mailboxes = yield* Mailboxes
    const syncs = yield* FiberSet.make(),
      waiting = yield* FiberMap.make<AccountId>()
    /** The account says what went wrong at the provider, and the next poll tries again. */
    const sync = Effect.fn('Background.sync')(
      (who: Who, id: AccountId, isWanted: (a: Local, now: number) => boolean) =>
        Effect.asVoid(
          Effect.result(
            mailboxes.alone(who, id, (a) =>
              Effect.flatMap(Clock.currentTimeMillis, (now) =>
                isWanted(a, now) ? mailboxes.sync(a) : Effect.void,
              ),
            ),
          ),
        ),
    )
    /** Asks first whether the owner of the account may still use it. */
    const allowed = Effect.fn('Background.allowed')(function* (a: Local, isWanted: typeof isDue) {
      // A directory outage must not authorize a sync. The next poll repairs what was missed.
      const found = yield* Effect.result(identity(a.owner))
      if (Result.isSuccess(found) && found.success) yield* sync(whoIs(found.success), a.id, isWanted)
    })
    const always = () => true
    return {
      /** Begins a sync, and does not wait for it. */
      begin: (who: Who, id: AccountId) => Effect.asVoid(FiberSet.run(syncs, sync(who, id, always))),
      /** After a notification of the provider. Several within a second are one sync. */
      wake: (a: Local) =>
        Effect.asVoid(
          FiberMap.run(waiting, a.id, Effect.delay(FiberSet.run(syncs, allowed(a, always)), '1 second'), {
            onlyIfMissing: true,
          }),
        ),
      /** All that are due. Another server may be faster, so each looks again once it has the account. */
      poll: Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const due: Local[] = []
        for (const a of yield* store.everyAccount)
          if (isDue(a, now) && !(yield* mailboxes.isBusy(a.id))) due.push(a)
        yield* Effect.forEach(due, (a) => allowed(a, isDue), { concurrency: 'unbounded', discard: true })
      }).pipe(Effect.withSpan('Background.poll')),
      /** Until nothing runs that somebody began. */
      idle: FiberSet.awaitEmpty(syncs),
    }
  }),
}) {
  static readonly layer = Layer.effect(
    Background,
    Effect.flatMap(People, ({ identity }) => Background.make(identity)),
  )
  /** Nobody has an account at a server with sample mail. */
  static readonly ofSamples = Layer.effect(
    Background,
    Background.make(() => Effect.succeed(null)),
  )
}
/** Polls every minute. One that fails, because the database is away for a moment, is made up for by the next. */
export const clock = Layer.effectDiscard(
  Effect.gen(function* () {
    const { poll } = yield* Background
    // A slow provider must not hold up the poll after it.
    const polls = yield* FiberSet.make()
    const heard = Effect.flatMap(Effect.result(poll), (done) =>
      Result.isFailure(done) ? Console.error('Background sync could not read the database.') : Effect.void,
    )
    yield* FiberSet.run(polls, heard).pipe(
      Effect.delay('1 minute'),
      Effect.repeat(Schedule.forever),
      Effect.forkScoped,
    )
  }),
)
