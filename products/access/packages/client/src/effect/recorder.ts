/** Tells Agent Access what agents did. It never makes an agent wait, and never fails its call. */
import { DateTime, Duration, Effect, Exit, Fiber, Scope } from "effect";
import type { ActionRecord, AgentIdentity } from "../api.ts";
import type { Done } from "../types.ts";
import type { Keeping } from "./access.ts";
import type { AccessFailure } from "./errors.ts";
import { awaited, endOf } from "./together.ts";

export interface Recorder {
  /** Call it for each tool that an agent used, however that ended. Goes on at once. */
  readonly record: (agent: AgentIdentity, done: Done) => Effect.Effect<void>;
  /**
   * When everything until now was sent or given up, after five seconds at most. The layers do this when
   * they close.
   */
  readonly recorded: Effect.Effect<void>;
}

/** Where nobody else would read it. */
export const unrecorded: Recorder = { record: () => Effect.void, recorded: Effect.void };

const MOST_AT_ONCE = 100;
/** While Agent Access is away. More than this is lost, so that memory stays bounded. */
const MOST_WAITING = 5_000;
/** For one try. Our own `call` gives up after ten seconds, and that of a program may never do. */
const LONGEST = "15 seconds";
const PAUSES = [500, 2_000, 8_000];
/**
 * For `recorded`. Docker kills a server ten seconds after it asked it to stop, and the server needs some
 * of them for the requests that are running.
 */
const LONGEST_STOP = Duration.seconds(5);
/** Of no use to say again. Any other reason can pass, as when the secret was just replaced. */
const FINAL = new Set(["invalid", "limit", "not_found"]);

// oxlint-disable-next-line effecttsgo/crypto-random-uuid -- `effect/crypto` can still change, and everybody who installs this would need the same one
const newId = () => crypto.randomUUID();
const codeOf = ({ code }: AccessFailure) => Effect.succeed({ code });

export const makeRecorder = Effect.fnUntraced(function* (
  options: Keeping & {
    readonly send: (actions: ActionRecord[]) => Effect.Effect<unknown, AccessFailure>;
    /** What waits here is cut short when a server stops. */
    readonly pause?: (ms: number) => Effect.Effect<void>;
  },
): Effect.fn.Return<Recorder & { readonly close: Effect.Effect<void> }> {
  // Its own, because what is being sent has to end after `recorded`, and not before.
  const scope = yield* Scope.make();
  const { send, waitUntil, pause = Effect.sleep } = options;
  const waiting: ActionRecord[] = [];
  let sending: {
    readonly fiber: Fiber.Fiber<void>;
    readonly end: Effect.Effect<Exit.Exit<void>>;
  } | null = null;
  let hurry = Promise.withResolvers<void>();

  const sendAll = Effect.gen(function* () {
    let tries = 0;
    let most = MOST_AT_ONCE;
    while (waiting.length) {
      const actions = waiting.slice(0, most);
      const error = yield* send(actions).pipe(
        Effect.as(null),
        // Agent Access knows an action by its id, so one that it did take is not written down twice.
        Effect.timeoutOrElse({
          duration: LONGEST,
          orElse: () => Effect.succeed({ code: "upstream" }),
        }),
        Effect.catchTags({ AccessRefused: codeOf, AccessUnreachable: codeOf }),
        // A program can give a `call` of its own. Whatever that throws may pass, such as `fetch failed`.
        // oxlint-disable-next-line kit/no-catch-all -- the next try can work, and the actions must not be lost
        Effect.catchDefect(() => Effect.succeed({ code: "upstream" })),
      );
      // Only the server knows how much it takes.
      if (error?.code === "limit" && actions.length > 1) {
        most = Math.ceil(actions.length / 2);
        continue;
      }
      if (error && !FINAL.has(error.code)) {
        const wait = PAUSES[tries++];
        // What is still waiting goes out with the next action, or when the server stops.
        if (wait === undefined) break;
        const hurried = Promise.withResolvers<void>();
        hurry = hurried;
        yield* Effect.raceFirst(pause(wait), awaited(hurried.promise));
        continue;
      }
      // What is refused for ever must not hold up the others.
      waiting.splice(0, actions.length);
      if (actions.length === 1) most = MOST_AT_ONCE;
      tries = 0;
    }
    // In the same step as the last look at what waits, so that nothing is left behind.
    sending = null;
  }).pipe(
    // However else it ends: otherwise nothing would ever be sent again.
    Effect.onError(() =>
      Effect.sync(() => {
        sending = null;
      }),
    ),
  );

  const start = Effect.gen(function* () {
    if (sending) return sending;
    const fiber = yield* Effect.forkIn(sendAll, scope);
    const ended = endOf(fiber, waitUntil);
    const begun = { fiber, end: awaited(ended) };
    // It is over already when there was nothing to wait for.
    if (!fiber.pollUnsafe()) sending = begun;
    return begun;
  });

  const finish = Effect.gen(function* () {
    // Nothing comes after this, so it does not wait for the next try.
    hurry.resolve();
    const ended = sending ? yield* sending.end : Exit.void;
    // Agent Access may be back since the last try.
    if (waiting.length && Exit.isSuccess(ended)) yield* (yield* start).end;
  });

  const recorded = finish.pipe(
    // Also while a layer closes, where nothing else can be interrupted.
    Effect.interruptible,
    Effect.timeoutOrElse({
      duration: LONGEST_STOP,
      // What was not sent stays, for a server that goes on after all.
      orElse: () => (sending ? Fiber.interrupt(sending.fiber) : Effect.void),
    }),
  );
  return {
    recorded,
    close: Effect.andThen(recorded, Scope.close(scope, Exit.void)),
    record: Effect.fnUntraced(function* (agent, { trace = null, item = null, ms, ...done }) {
      const { organization, person } = agent;
      if (!organization || waiting.length >= MOST_WAITING) return;
      const now = yield* DateTime.now;
      const at = DateTime.formatIso(now);
      waiting.push({
        ...{ id: newId(), at },
        ...{ organization, person: person.id, connection: agent.agent.id },
        ...{ trace, item, ms: ms === undefined ? null : Math.round(ms), ...done },
      });
      yield* start;
    }),
  };
});
