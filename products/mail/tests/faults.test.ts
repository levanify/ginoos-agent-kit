// What Mail does again and again goes on after a round that goes wrong, and one mailbox holds up no other.

import assert from "node:assert/strict";
import { test } from "node:test";
import { People } from "@agent-access/client/effect";
import { Context, Effect, Exit, Layer, Redacted, References, Scope } from "effect";
import { TestClock } from "effect/testing";
import { backgroundLayer, clock } from "../src/background.ts";
import { AccountId } from "../src/inputs.ts";
import { mail } from "../src/layers.ts";
import { Mailboxes } from "../src/mailbox.ts";
import { Database, type DatabaseError, Store } from "../src/store.ts";
import {
  client,
  fake,
  giveWay,
  grant,
  input,
  key,
  must,
  origin,
  person,
  signedIn,
  store,
} from "./helpers.ts";
import { mime, newAccount, Store as Promised } from "./promised.ts";

/** What the server of a database says while it goes away. */
const goesAway = "DO $$ BEGIN RAISE EXCEPTION 'gone' USING ERRCODE = '08006'; END $$";
type Fault = (db: Database["Service"]) => Effect.Effect<never, DatabaseError>;
const faults = {
  "an unexpected error": () => Effect.die(new TypeError("Not expected")),
  "a database that fails once": (db) => Effect.andThen(db.run(goesAway), Effect.never),
  "a service that never answers": () => Effect.never,
} satisfies Record<string, Fault>;
/** Lets time go by. The clock is pretended and the database is real, so the work goes on after each step. */
const pass = Effect.fnUntraced(function* (db: Promised, seconds: number) {
  for (let i = 0; i < seconds / 10; i++) {
    yield* TestClock.adjust("10 seconds");
    yield* Effect.promise(() => giveWay(db));
  }
});
const silently = Effect.provideService(References.MinimumLogLevel, "None");
const never = () => new Promise<never>(() => undefined);

type Office = {
  /** What Gmail answers about the mailbox of this name. */
  readonly answer?: (name: string) => Response | Promise<Response>;
  readonly storeOf?: (real: Store["Service"], db: Database["Service"]) => Store["Service"];
  readonly identity?: (real: People["Service"]["identity"]) => People["Service"]["identity"];
};
/** A server with the mailboxes of Ann and Ben, whose clock the test moves. Nothing is closed, as some work never ends. */
async function office({ answer = () => Response.json({ historyId: "1" }), ...given }: Office = {}) {
  const db = await store(false),
    people = signedIn();
  const boxOf = async (name: string) => {
    const token = { ...grant, access: name, subject: name, expires: Date.now() + 1e9 },
      a = newAccount(people.person(name).id, "gmail", name + "@example.com", token);
    await db.insert(a);
    return a;
  };
  const ann = await boxOf("ann"),
    ben = await boxOf("ben");
  const fetched: typeof fetch = async (_, init) =>
    answer(must(new Headers(init?.headers).get("Authorization")).slice("Bearer ".length));
  const gmail = { id: client.id, secret: Redacted.make(client.secret) };
  const kept = Layer.succeed(
      Store,
      given.storeOf?.(db.real, Context.get(db.context, Database)) ?? db.real,
    ),
    known = people.people;
  const parts = backgroundLayer.pipe(
    Layer.provideMerge(mail({ setup: { origin, push: {}, clients: { gmail } }, fetch: fetched })),
    Layer.provideMerge(Layer.provideMerge(kept, Layer.succeedContext(db.context))),
    Layer.provideMerge(
      Layer.succeed(People, {
        ...known,
        identity: given.identity?.(known.identity) ?? known.identity,
      }),
    ),
    Layer.provideMerge(TestClock.layer({ warningDelay: "1 hour" })),
  );
  const scope = Scope.makeUnsafe(),
    context = await Effect.runPromise(Layer.buildWithScope(parts, scope));
  await Effect.runPromise(Effect.provideContext(TestClock.setTime(Date.now()), context));
  const work = <A, E>(work: Effect.Effect<A, E, Layer.Success<typeof parts>>) =>
    Effect.runPromise(silently(Effect.provideContext(work, context)));
  return {
    ...{ db, ann, ben, work },
    begin: () => work(Effect.asVoid(Layer.buildWithScope(clock, scope))),
    pass: (seconds: number) => work(pass(db, seconds)),
    /** Whose mailbox was synced. */
    synced: async () =>
      (await db.accounts()).filter((a) => a.synced > 0).map((a) => a.email.split("@")[0]),
  };
}

for (const [name, fault] of Object.entries(faults))
  test("the mail of everybody comes after " + name + " in the round before", async () => {
    let asked = 0;
    const o = await office({
      storeOf: (real, db) => ({
        ...real,
        everyAccount: Effect.suspend(() => (++asked === 1 ? fault(db) : real.everyAccount)),
      }),
    });
    await o.begin();
    await o.pass(240);
    assert.deepEqual(await o.synced(), ["ann", "ben"]);
  });

test("an account that cannot be read keeps nobody else from their mail", async () => {
  const o = await office();
  await o.db.db.run("UPDATE accounts SET body = 'broken' WHERE id = $1", [o.ann.id]);
  await o.begin();
  await o.pass(90);
  const { synced } = await o.db.account(person(o.ben.owner), o.ben.id);
  assert.ok(synced > 0);
});
test("something in one mailbox that cannot be read keeps nobody else from their mail", async () => {
  const o = await office();
  const values = [o.ann.id, "broken"];
  await o.db.db.run(
    "INSERT INTO submissions(account, id, draft, revision, body) VALUES($1, $2, $2, $2, $2)",
    values,
  );
  await o.begin();
  await o.pass(90);
  assert.deepEqual(await o.synced(), ["ben"]);
});
test("a provider that does not answer for one mailbox keeps nobody else from their mail, and is asked again", async () => {
  let asked = 0;
  const answer = (name: string) =>
    name === "ann" && ++asked === 1 ? never() : Response.json({ historyId: "1" });
  const o = await office({ answer });
  await o.begin();
  await o.pass(80);
  assert.deepEqual(await o.synced(), ["ben"]);
  await o.pass(120);
  assert.deepEqual(await o.synced(), ["ann", "ben"]);
});
for (const [name, fault] of Object.entries({
  ...{
    "fails unexpectedly": Effect.die(new TypeError("Not expected")),
    "never answers": Effect.never,
  },
}))
  test(
    "a directory that " + name + " for one person keeps nobody else from their mail",
    async () => {
      let asked = 0;
      const o = await office({ identity: (real) => (id) => (++asked === 1 ? fault : real(id)) });
      await o.begin();
      await o.pass(200);
      assert.deepEqual(await o.synced(), ["ann", "ben"]);
    },
  );

/** A store whose first renewal of a claim goes wrong. */
const renewing = async (fault: Fault) => {
  const db = await store(false),
    real = Context.get(db.context, Database);
  const a = newAccount("ann", "gmail", input.from, grant);
  await db.insert(a);
  const seen = { renewals: 0 };
  const run: typeof real.run = (statement, values) =>
    Effect.suspend(() =>
      statement.includes("AND busy_by = $1") && ++seen.renewals === 1
        ? fault(real)
        : real.run(statement, values),
    );
  const kept = Store.make(Redacted.make(key)).pipe(
    Effect.provideService(Database, { ...real, run }),
  );
  return { a, db, seen, kept };
};
for (const [name, fault] of Object.entries(faults))
  test("a mailbox stays claimed during a long sync, also after " + name, async () => {
    const { a, db, seen, kept } = await renewing(fault);
    const work = Effect.gen(function* () {
      const scope = yield* Scope.make(),
        store = yield* kept;
      yield* Scope.provide(store.claim(person("ann"), AccountId.make(a.id)), scope);
      yield* pass(db, 15);
      // The one that failed is made up for before the 30 seconds of the claim are over.
      yield* pass(db, 14);
      const { renewals } = seen;
      yield* pass(db, 60);
      yield* Effect.forkDetach(Scope.close(scope, Exit.void));
      return renewals;
    });
    const inTime = await Effect.runPromise(silently(Effect.provide(work, TestClock.layer())));
    assert.ok(inTime >= 2, "The claim has run out");
    assert.ok(seen.renewals > 5);
  });

test("whoever waits for a mailbox hears after a minute that it is busy, and nothing was done", async () => {
  const o = await office();
  const { release } = await o.db.claim(person(o.ann.owner), o.ann.id);
  let worked = 0;
  const use = Mailboxes.use((all) =>
    all.alone(person(o.ann.owner), AccountId.make(o.ann.id), () => Effect.sync(() => ++worked)),
  );
  let heard: unknown = "waits";
  const waiting = o.work(use).then(
    () => (heard = "worked"),
    (error: unknown) => (heard = error instanceof Error && "code" in error ? error.code : error),
  );
  await o.pass(90);
  assert.equal(heard, "busy");
  await waiting;
  await release();
  await o.pass(10);
  assert.equal(worked, 0);
  assert.equal(await o.work(use), 1);
});
test("work that takes longer than a minute is not broken off", async () => {
  const o = await office();
  const slow = Mailboxes.use((all) =>
    all.alone(person(o.ann.owner), AccountId.make(o.ann.id), () =>
      Effect.as(Effect.sleep("5 minutes"), "done"),
    ),
  );
  const working = o.work(slow);
  await o.pass(360);
  assert.equal(await working, "done");
});

const raw = await mime(input);
for (const [name, fault] of Object.entries(faults).slice(0, 2))
  test(
    "a send whose end could not be noted because of " + name + " is not asked for again",
    async () => {
      const db = await store();
      let sends = 0,
        noted = 0;
      const record: Store["Service"]["record"] = (a, s) =>
        Effect.suspend(() =>
          ++noted === 1 ? fault(Context.get(db.context, Database)) : db.real.record(a, s),
        );
      const shaky = new Promised(
        db.runtime,
        Context.add(db.context, Store, { ...db.real, record }),
      );
      const headers = [{ name: "From", value: input.from }];
      const message = { id: "v1", threadId: "t", labelIds: ["DRAFT"], raw, payload: { headers } };
      const answer = (path: string) => {
        if (path !== "/drafts/send") return Response.json({ message });
        sends++;
        return Response.json({ id: "sent" });
      };
      const { box } = await fake("gmail", answer, {}, shaky);
      await assert.rejects(box.send("d", "v1", "key"));
      assert.equal((await box.send("d", "v1", "key")).state, "checking");
      assert.equal(sends, 1);
    },
  );
