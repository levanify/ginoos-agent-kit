// What a mailbox can do, and what Gmail and Graph share: a signed request that stays inside one account.
import { Clock, Context, Effect, Layer, Redacted, Ref, Result, type Schema } from "effect";
import {
  accessEnded,
  changedThere,
  goneThere,
  providerFailed,
  type RemoteFailure,
  throttled,
  wrongPlace,
} from "./failures.ts";
import type { Action, Draft, DraftId, MessageId } from "./inputs.ts";
import { Authorization } from "./oauth.ts";
import { type Answer, Outside, shaped } from "./outside.ts";
import type { Setup } from "./setup.ts";
import { type DatabaseError, Store } from "./store.ts";
import type { Detail, Local, Summary } from "./stored.ts";

export const bases = {
  gmail: "https://gmail.googleapis.com/gmail/v1/users/me",
  outlook: "https://graph.microsoft.com/v1.0/me",
};
export type Trouble = RemoteFailure | DatabaseError;
type Call = {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
};
/**
 * What we need of a mailbox, whichever provider has it: Gmail, Outlook, or nobody for sample mail. One of these serves
 * one piece of work.
 */
export interface Mailbox {
  readonly remote: Remote;
  /** One message as the provider has it now. */
  readonly metadata: (id: MessageId) => Effect.Effect<Summary, Trouble>;
  readonly open: (id: MessageId) => Effect.Effect<Detail, Trouble>;
  readonly draft: (id: DraftId) => Effect.Effect<Detail, Trouble>;
  readonly save: (d: Draft, parent?: Detail, prior?: Detail) => Effect.Effect<Detail, Trouble>;
  readonly discard: (id: DraftId) => Effect.Effect<void, Trouble>;
  /** Asks once, whatever comes back. */
  readonly send: (id: DraftId) => Effect.Effect<MessageId, Trouble>;
  readonly update: (m: Summary, x: Action) => Effect.Effect<Summary, Trouble>;
  /** Brings the list, the folders and the senders up to date, and moves the checkpoints of the account on. */
  readonly sync: Effect.Effect<void, Trouble>;
  /** Has the provider tell us of new mail from now on. If it cannot, the account says so. */
  readonly watch: Effect.Effect<void, never, Setup>;
  /** What it gives is stored by then, and so is what `thread` gives. */
  readonly find: (term: string) => Effect.Effect<{ items: Summary[]; partial: boolean }, Trouble>;
  readonly thread: (id: string) => Effect.Effect<Summary[], Trouble>;
}
export type Remote = Effect.Success<ReturnType<Remotes["Service"]["of"]>>;

/** The address of a request, if it is one of this account. A provider names the next page by a whole address. */
export function addressOf(
  provider: Local["provider"],
  path: string,
): Result.Result<URL, RemoteFailure> {
  const base = new URL(bases[provider]),
    url = URL.parse(path.startsWith("https://") ? path : base.href + path);
  if (!url || url.origin !== base.origin || url.username || url.password)
    return Result.fail(wrongPlace());
  const isSubscription =
    provider === "outlook" && /^\/v1\.0\/subscriptions(\/[a-zA-Z0-9._-]+)?$/.test(url.pathname);
  return isSubscription || url.pathname.startsWith(base.pathname + "/")
    ? Result.succeed(url)
    : Result.fail(wrongPlace());
}

/** How long a provider wants to be left alone, in milliseconds. It gives seconds or a date. A minute if it is unclear. */
const waitOf = (said: string | null, now: number) => {
  const seconds = Number(said) || (Date.parse(said ?? "") - now) / 1000;
  return seconds > 0 ? 1000 * seconds : 60000;
};

export class Remotes extends Context.Service<Remotes>()("agent-mail-sdk/remote/Remotes", {
  make: Effect.gen(function* () {
    const store = yield* Store,
      auth = yield* Authorization,
      outside = yield* Outside;
    /** For one piece of work with this account, by whoever has claimed it. */
    const of = Effect.fnUntraced(function* (a: Local) {
      const touched = yield* Ref.make(false);
      const send = Effect.fnUntraced(function* (url: URL, { method = "GET", body, headers }: Call) {
        const token = yield* auth.token(a);
        const write = method !== "GET";
        const answer = yield* outside
          .ask(url, {
            method,
            headers: {
              Authorization: "Bearer " + Redacted.value(token),
              "Content-Type": "application/json",
              ...(a.provider === "outlook" ? { Prefer: 'IdType="ImmutableId"' } : {}),
              ...headers,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            seconds: 20,
          })
          .pipe(
            Effect.tapErrorTag("Unreachable", (e) =>
              Ref.update(touched, (was) => was || (write && e.connected)),
            ),
          );
        const { status } = answer;
        const refused = status >= 400 && status < 500 && status !== 408;
        if (write && !refused) yield* Ref.set(touched, true);
        return { answer, token };
      });
      const understood = Effect.fnUntraced(function* ({ status, ok, text, headers }: Answer) {
        if (status === 401) return yield* accessEnded();
        if (status === 404 || status === 410) return yield* goneThere(status);
        if (status === 412) return yield* changedThere();
        if (status === 429 || (status === 403 && /rateLimit|quota/i.test(text))) {
          const now = yield* Clock.currentTimeMillis;
          yield* store.change(a, { backoff: now + waitOf(headers.get("Retry-After"), now) });
          return yield* throttled();
        }
        return ok ? text : yield* providerFailed(status);
      });
      /** Sends a request whose answer does not matter, as long as the provider accepted it. */
      const request = Effect.fn("Remote.request")(function* (path: string, call: Call = {}) {
        const url = yield* Effect.fromResult(addressOf(a.provider, path));
        const { answer, token } = yield* send(url, call);
        if (answer.status !== 401 || !a.grant || (call.method ?? "GET") !== "GET")
          return yield* understood(answer);
        // Another request may have had the same answer, and got a new token already.
        if (Redacted.value(a.grant.access) === Redacted.value(token))
          a.grant = { ...a.grant, expires: 0 };
        return yield* understood((yield* send(url, call)).answer);
      });
      /** Sends a request and gives the answer in the shape of `schema`. */
      const read = <A>(schema: Schema.ConstraintDecoder<A>, path: string, call?: Call) =>
        Effect.flatMap(request(path, call), shaped(schema));
      return {
        ...{ a, store, request, read, ask: outside.ask },
        keep: (found: readonly Summary[]) =>
          Effect.forEach(found, (m) => store.put(a, m), { concurrency: 1, discard: true }),
        /**
         * True once a write may have changed something at the provider. One that it refused, or that never
         * reached it, does not count. An unclear answer does.
         */
        touched: Ref.get(touched),
      };
    });
    return { of };
  }),
}) {}
export const remotesLayer = Layer.effect(Remotes, Remotes.make);

type Load = (id: MessageId) => Effect.Effect<Summary, Trouble>;
/**
 * Brings these messages up to date, four at a time. One that the provider cannot give is noted, so that
 * it holds up no other. Four at once are an outage: then the rest waits for the next sync, which begins
 * with those that were not tried yet.
 */
export const takeWith = ({ a, store }: Remote, metadata: Load) => {
  const load = (id: MessageId) =>
    Effect.flatMap(metadata(id), (m) => store.put(a, m)).pipe(
      Effect.catchTag("Missing", (e): Effect.Effect<void, Trouble> =>
        e.status === 404 ? store.drop(a, id) : Effect.fail(e),
      ),
    );
  return Effect.fn("Remote.take")(function* (ids: Iterable<MessageId>) {
    const missed = new Set(a.missed);
    const fresh = new Set(ids),
      again = [...missed].filter((id) => fresh.has(id));
    const rows = [...[...fresh].filter((id) => !missed.has(id)), ...again];
    for (let i = 0; i < rows.length; i += 4) {
      const group = rows.slice(i, i + 4);
      const results = yield* Effect.forEach(group, (id) => Effect.result(load(id)), {
        concurrency: 4,
      });
      const reasons = results.flatMap((r) => (Result.isFailure(r) ? [r.failure] : []));
      const refused = reasons.find((e) => e._tag === "AccessEnded" || e._tag === "Throttled");
      if (refused) return yield* refused;
      const known = group.every((id) => missed.has(id));
      for (const [n, id] of group.entries()) {
        missed.delete(id);
        const result = results[n];
        if (!result || Result.isSuccess(result)) continue;
        missed.add(id);
        yield* store.keep(a, id);
      }
      a.missed = [...missed];
      const [first] = reasons;
      if (!first || reasons.length < 4) continue;
      if (known) return;
      return yield* first;
    }
  });
};
