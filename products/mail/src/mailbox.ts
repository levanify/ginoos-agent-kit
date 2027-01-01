// What can be done with a mailbox. Whoever works with one has it alone, on this server and on every other.
import { randomUUID } from "node:crypto";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  RcMap,
  Redacted,
  Result,
  Semaphore,
} from "effect";
import {
  isOpen,
  isPaused,
  newAccount,
  publicAccount,
  same,
  summary,
  verified,
  type Who,
} from "./accounts.ts";
import { checkFiles } from "./content.ts";
import { demoDraft, demoUpdate } from "./demo.ts";
import * as failures from "./failures.ts";
import { gmail } from "./gmail.ts";
import { graph } from "./graph.ts";
import {
  AccountId,
  type Action,
  type Draft,
  type DraftId,
  MessageId,
  type SendKey,
} from "./inputs.ts";
import { renewWatch, unsubscribe } from "./notifications.ts";
import { Outside } from "./outside.ts";
import { type Mailbox, Remotes, type Trouble } from "./remote.ts";
import { mentions } from "./search.ts";
import { Setup } from "./setup.ts";
import { Store } from "./store.ts";
import type { Detail, Grant, Local, Submission, Summary } from "./stored.ts";

/** A mailbox that a provider let somebody into. `accountId` when it has to be the one that they had. */
type Found = {
  readonly email: string;
  readonly grant: Grant;
  readonly organization?: string | null;
  readonly accountId?: AccountId | undefined;
};
type Attach = (
  who: Who,
  provider: Local["provider"],
  found: Found,
) => Effect.Effect<Local, Trouble>;
type Named = { readonly draftId: DraftId; readonly revision: string };
/** For what else works with a mailbox to end, such as a first sync. */
const longestWait = "1 minute";
const newAccountId = Effect.map(Effect.sync(randomUUID), (id) => AccountId.make(id));
const newMessage = Effect.map(Effect.sync(randomUUID), (id) => MessageId.make(id));

export class Mailboxes extends Context.Service<Mailboxes>()("agent-mail-sdk/mailbox/Mailboxes", {
  make: Effect.gen(function* () {
    const store = yield* Store,
      remotes = yield* Remotes,
      outside = yield* Outside,
      setup = yield* Setup;
    const lanes = yield* RcMap.make({ lookup: (_: AccountId) => Semaphore.make(1) });

    /**
     * Works with an account of this person while nobody else does, on this server or on another one: a mailbox has one
     * sync, one save, one send and one renewal of its access at a time. The only way to work with an account. Whoever
     * does not get it within a minute hears that, and then nothing was done.
     */
    const alone = <A, E, R>(who: Who, id: AccountId, work: (a: Local) => Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const began = yield* Deferred.make<void>();
        const inside = Effect.gen(function* () {
          const lane = yield* RcMap.get(lanes, id);
          const claimed = Effect.tap(store.claim(who, id), () =>
            Deferred.succeed(began, undefined),
          );
          return yield* lane.withPermit(Effect.scoped(Effect.flatMap(claimed, work)));
        }).pipe(Effect.scoped);
        const tooLate = Effect.sleep(longestWait).pipe(
          Effect.andThen(Deferred.isDone(began)),
          Effect.flatMap((hasBegun) =>
            hasBegun ? Effect.never : Effect.fail(failures.mailboxBusy()),
          ),
        );
        return yield* Effect.raceFirst(inside, tooLate);
      });
    const mailbox = (a: Local): Effect.Effect<Mailbox> =>
      Effect.map(remotes.of(a), a.provider === "gmail" ? gmail : graph);

    /** Stores a mailbox, or its new access when the person already has it for that organization. */
    const attach: Attach = Effect.fn("Mailboxes.attach")(function* (who, provider, found) {
      const { email, grant, organization = null, accountId } = found;
      if (organization !== null && !who.organizations.includes(organization))
        return yield* failures.missing();
      const id = yield* newAccountId;
      const fresh = newAccount({ id, owner: who.owner, provider, email, grant, organization });
      const kept = yield* store.connect(who, fresh, accountId);
      if (kept.id === id) return fresh;
      // Waits for what runs on the mailbox, because that ends by writing what it began with.
      const again = alone(who, kept.id, (a) => {
        const aliases = [email, ...a.aliases.filter((x) => !same(x, a.email) && !same(x, email))];
        // Without `settings` the next sync asks the provider for the senders again.
        const { settings: _old, ...checkpoints } = a.checkpoints;
        return Effect.as(
          store.change(a, { grant, email, aliases, checkpoints, error: undefined }),
          a,
        );
      });
      // It may have been disconnected meanwhile.
      return yield* Effect.catchTag(again, "Missing", () => attach(who, provider, found));
    });

    const findIn = Effect.fn("Mailboxes.findIn")(function* (a: Local, term: string) {
      if (a.demo) {
        const items = (yield* store.all(a)).filter((m) => mentions(m, term));
        return { items: items.map(summary), partial: false };
      }
      const found = yield* (yield* mailbox(a)).find(term);
      for (const m of found.items) yield* store.put(a, m);
      return found;
    });
    /** Asks the providers. An account that cannot answer is named, and holds up no other. */
    const find = Effect.fn("Mailboxes.find")(function* (
      who: Who,
      term: string,
      accountId?: AccountId,
    ) {
      const accounts = accountId
        ? [yield* store.account(who, accountId)]
        : yield* store.accounts(who);
      const groups = yield* Effect.forEach(
        accounts,
        ({ id }) =>
          Effect.map(Effect.result(alone(who, id, (a) => findIn(a, term))), (found) => ({
            id,
            found,
          })),
        { concurrency: "unbounded" },
      );
      const items = groups
        .flatMap(({ found }) => (Result.isSuccess(found) ? found.success.items : []))
        .sort((a, b) => b.date - a.date);
      const those = (some: (found: (typeof groups)[number]["found"]) => boolean) =>
        groups.filter((g) => some(g.found)).map((g) => g.id);
      const partial = those((found) => Result.isSuccess(found) && found.success.partial);
      return { items, total: items.length, unavailable: those(Result.isFailure), partial };
    });

    /** Looks at the provider how a send ended. Never sends again. */
    const reconcile = Effect.fn("Mailboxes.reconcile")(function* (a: Local, s: Submission) {
      const id = s.messageId ?? (a.provider === "outlook" ? MessageId.make(s.draftId) : undefined);
      if (a.demo || !isOpen(s) || !id) return s;
      const look = Effect.gen(function* () {
        const row = yield* (yield* mailbox(a)).metadata(id);
        if (row.folder !== "sent" && !(a.provider === "gmail" && row.tags.includes("SENT")))
          return s;
        const sent: Submission = { ...s, state: "sent", messageId: id };
        yield* store.put(a, row);
        yield* store.record(a, sent);
        return sent;
      });
      const seen = yield* Effect.result(look);
      // Sent may not yet be visible there, and then nothing is known that was not known before.
      return Result.getOrElse(seen, () => s);
    });
    /** Reads what is new. Whatever happens, the account keeps how far it came, and says what went wrong. */
    const sync = Effect.fn("Mailboxes.sync")(function* (a: Local) {
      const began = yield* Clock.currentTimeMillis;
      if (isPaused(a, began)) return yield* failures.coolingDown();
      const work = Effect.gen(function* () {
        if (a.demo) return;
        const box = yield* mailbox(a);
        yield* box.sync;
        for (const s of (yield* store.pending(a)).slice(0, 5)) yield* reconcile(a, s);
        // Without notifications the mail comes a minute later, and the account says so.
        const watched = yield* Effect.result(renewWatch(box.remote));
        a.pushError = Result.isFailure(watched);
      });
      yield* work.pipe(
        Effect.onExit((exit) => {
          // From the start, because the next one is due a minute after this one began, however long it took.
          if (Exit.isSuccess(exit)) Object.assign(a, { synced: began, error: undefined });
          else if (!Cause.hasInterruptsOnly(exit.cause)) {
            const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
            a.error =
              failures.saidIn(failure)?.message ?? "Provider unavailable. Showing cached mail.";
          }
          const {
            synced,
            error,
            partial,
            missed,
            pushError,
            aliases,
            collections,
            folders,
            checkpoints,
          } = a;
          const seen = { synced, error, partial, missed, pushError };
          return store.change(a, { ...seen, aliases, collections, folders, checkpoints });
        }),
        Effect.provideService(Setup, setup),
      );
      return publicAccount(a);
    });

    const open = Effect.fn("Mailboxes.open")(function* (a: Local, id: MessageId) {
      const m = a.demo ? yield* store.whole(a, id) : yield* (yield* mailbox(a)).open(id);
      yield* store.put(a, m);
      return m;
    });
    /** The draft as it is now, if nobody changed it since `revision`. */
    const checkDraft = Effect.fn("Mailboxes.checkDraft")(function* (
      a: Local,
      id: DraftId,
      revision?: string,
    ) {
      const current = a.demo
        ? yield* store.whole(a, MessageId.make(id))
        : yield* (yield* mailbox(a)).draft(id);
      const isTheSame = current.draftId === id && current.revision === revision;
      return isTheSame ? current : yield* failures.draftChanged();
    });
    const save = Effect.fn("Mailboxes.save")(function* (a: Local, d: Draft) {
      if (!verified(a, d.from)) return yield* failures.wrongSender();
      yield* Effect.fromResult(checkFiles(d));
      if (!d.draftId && d.kind !== "new" && !d.parent) return yield* failures.noOriginal();
      const prior = d.draftId ? yield* checkDraft(a, d.draftId, d.revision) : undefined;
      const parent = !prior && d.parent ? yield* open(a, d.parent) : undefined;
      const { save: write, remote } = yield* mailbox(a);
      const made = a.demo ? demoDraft(a, d, parent, prior) : write(d, parent, prior);
      const saved = yield* Effect.result(made);
      if (Result.isFailure(saved))
        return yield* (yield* remote.touched) ? failures.saveUnclear() : Effect.fail(saved.failure);
      const m = saved.success;
      yield* store.transaction(
        Effect.andThen(prior ? store.drop(a, prior.id) : Effect.void, store.put(a, m)),
      );
      return m;
    });

    /**
     * Asks the provider once, between two notes in the database. Only a refusal, or no connection at all, allows
     * another try. Whatever is unclear stays `checking`, and so does what a stop in the middle leaves behind.
     */
    const sendOnce = Effect.fn("Mailboxes.sendOnce")(function* (
      a: Local,
      s: Submission,
      current: Detail,
    ) {
      yield* store.reserve(a, s);
      const { send, remote } = yield* mailbox(a);
      const outcome = yield* Effect.exit(send(s.draftId));
      if (Exit.isFailure(outcome)) {
        const after: Submission = (yield* remote.touched) ? s : { ...s, state: "rejected" };
        yield* store.record(a, after);
        return after;
      }
      const after: Submission = { ...s, messageId: outcome.value, state: "submitted" };
      // The next sync drops it too, and the mail is on its way whether this works or not.
      yield* Effect.result(store.drop(a, current.id));
      yield* store.record(a, after);
      return after;
    }, Effect.uninterruptible);
    const sendSample = Effect.fn("Mailboxes.sendSample")(function* (
      a: Local,
      s: Submission,
      current: Detail,
    ) {
      const id = yield* newMessage,
        date = yield* Clock.currentTimeMillis;
      const after: Submission = { ...s, messageId: id, state: "sent" };
      yield* store.reserve(a, s);
      yield* store.transaction(
        Effect.gen(function* () {
          yield* store.drop(a, current.id);
          yield* store.put(a, { ...current, id, date, draftId: undefined, folder: "sent" });
          yield* store.record(a, after);
        }),
      );
      return after;
    });
    const submit = Effect.fn("Mailboxes.submit")(function* (
      a: Local,
      key: SendKey,
      reviewed: Named,
    ) {
      const { draftId, revision } = reviewed;
      const existing = yield* store.submission(a, key);
      if (existing) {
        const isTheSame = existing.draftId === draftId && existing.revision === revision;
        return isTheSame ? existing : yield* failures.keyUsed();
      }
      const current = yield* checkDraft(a, draftId, revision);
      if (!current.to.length && !current.cc.length && !current.bcc.length)
        return yield* failures.noRecipient();
      if (!verified(a, current.from.email)) return yield* failures.unverified();
      const at = yield* Clock.currentTimeMillis;
      const s: Submission = {
        draftId,
        revision,
        id: key,
        state: "checking",
        at,
        subject: current.subject,
      };
      const answered = yield* a.demo ? sendSample(a, s, current) : sendOnce(a, s, current);
      return yield* reconcile(a, answered);
    });
    const status = Effect.fn("Mailboxes.status")(function* (a: Local, key: SendKey) {
      const s = yield* store.submission(a, key);
      return s ? yield* reconcile(a, s) : yield* failures.missing();
    });

    const updateOne = Effect.fn("Mailboxes.updateOne")(function* (
      a: Local,
      id: MessageId,
      asked: Action,
    ) {
      let m: Summary = yield* store.get(a, id),
        x = asked;
      const box = yield* mailbox(a);
      if (x.type === "undo") {
        if (!a.demo) m = yield* box.metadata(m.id);
        if (m.folder !== x.folder) return yield* failures.movedThere();
        x = { type: "restore" };
      }
      if (m.folder === "drafts") return yield* failures.isDraft();
      const known = (wanted: string, isMove: boolean) =>
        a.collections.some((c) => c.id === wanted && (c.kind === "folder") === isMove);
      if ("id" in x && !known(x.id, x.type === "move")) return yield* failures.missing();
      const change = x;
      const changed = yield* a.demo
        ? Effect.map(store.get(a, m.id), (kept) => demoUpdate(kept, change))
        : box.update(m, change);
      if (changed.id !== m.id) yield* store.drop(a, m.id);
      yield* store.put(a, changed);
    });
    /** Each for itself: one that fails says so, and the others still change. */
    const update = Effect.fn("Mailboxes.update")(
      (a: Local, ids: readonly MessageId[], action: Action) =>
        Effect.forEach(
          new Set(ids),
          (id) =>
            Effect.map(Effect.result(updateOne(a, id, action)), (done) =>
              Result.isSuccess(done)
                ? { id }
                : {
                    id,
                    error: failures.saidIn(done.failure)?.message ?? "Unable to update message.",
                  },
            ),
          { concurrency: 1 },
        ),
    );

    const thread = Effect.fn("Mailboxes.thread")(function* (a: Local, id: string) {
      const rows = a.demo
        ? (yield* store.list(a)).filter((m) => m.thread === id)
        : yield* (yield* mailbox(a)).thread(id);
      if (!a.demo) for (const m of rows) yield* store.put(a, m);
      return rows.sort((x, y) => x.date - y.date);
    });
    const discard = Effect.fn("Mailboxes.discard")(function* (
      a: Local,
      { draftId, revision }: Named,
    ) {
      const m = yield* checkDraft(a, draftId, revision);
      if (!a.demo) yield* (yield* mailbox(a)).discard(draftId);
      yield* store.drop(a, m.id);
    });
    const disconnect = Effect.fn("Mailboxes.disconnect")(function* (a: Local) {
      // What the provider still sends ends by itself, and nobody hears it.
      if (!a.demo) yield* Effect.result(unsubscribe((yield* mailbox(a)).remote));
      yield* store.remove(a);
      if (a.provider !== "gmail" || !a.grant) return;
      const body = new URLSearchParams({ token: Redacted.value(a.grant.refresh) });
      const revoke = new URL("https://oauth2.googleapis.com/revoke");
      // The person can also remove access at Google.
      yield* Effect.result(outside.ask(revoke, { method: "POST", body, seconds: 5 }));
    });
    return {
      ...{
        alone,
        attach,
        find,
        sync,
        open,
        save,
        submit,
        status,
        update,
        thread,
        discard,
        disconnect,
      },
      ...{ mailbox, reconcile },
      /** Whether something here works with it right now. */
      isBusy: (id: AccountId) => RcMap.has(lanes, id),
    };
  }),
}) {}
export const mailboxesLayer = Layer.effect(Mailboxes, Mailboxes.make);
