// The server for tests that wait with promises. The names and what they take are those of the server before it
// moved to Effect, so the same tests hold both. A grant and a secret are plain texts here, to compare them.
import { randomUUID } from "node:crypto";
import { type JustMe, layerJustMe, People, type PeopleShape } from "@agent-access/client/effect";
import { Context, Effect, Exit, Layer, ManagedRuntime, Redacted, Scope } from "effect";
import * as accounts from "../src/accounts.ts";
import { operations, run } from "../src/actions.ts";
import { Background, backgroundLayer, backgroundOfSamples } from "../src/background.ts";
import * as sample from "../src/demo.ts";
import type { Push } from "../src/facts.ts";
import { graph } from "../src/graph.ts";
import {
  AccountId,
  type Action,
  type DraftId,
  MessageId,
  type Search,
  SendKey,
} from "../src/inputs.ts";
import { mail as services } from "../src/layers.ts";
import { Mailboxes } from "../src/mailbox.ts";
import * as mimes from "../src/mime.ts";
import { renewWatch, unsubscribe } from "../src/notifications.ts";
import { Authorization as Auth } from "../src/oauth.ts";
import { Remotes } from "../src/remote.ts";
import { makeServer } from "../src/server.ts";
import * as stores from "../src/store.ts";
import type * as stored from "../src/stored.ts";
import type { Detail, Draft, FilePart, Message, Provider, Submission } from "../src/types.ts";

export type Who = accounts.Who;
export type Grant = { access: string; refresh: string; expires: number; subject: string };
type Watch = { id: string; renew: number; secret?: string | undefined };
type Plain = { grant?: Grant | undefined; watch?: Watch | undefined };
export type Local = Omit<stored.Local, keyof Plain | "missed"> &
  Plain & { missed?: string[] | undefined };
export type Config = {
  origin: string;
  push?: Push;
  clients: Partial<Record<Provider, { id: string; secret: string }>>;
  fetch?: typeof fetch;
};
export const operation = { options: Object.keys(operations) as (keyof typeof operations)[] };

const sealedGrant = ({ access, refresh, ...rest }: Grant): stored.Grant => ({
  ...{ ...rest, access: Redacted.make(access), refresh: Redacted.make(refresh) },
});
const openGrant = ({ access, refresh, ...rest }: stored.Grant): Grant => ({
  ...{ ...rest, access: Redacted.value(access), refresh: Redacted.value(refresh) },
});
type Some<T> = { [K in keyof T]?: T[K] | undefined };
/** The same fields with secrets that no log shows. Fields that are not there stay away. */
const hide = <T extends Some<Local>>(some: T) =>
  ({
    ...some,
    ...(some.grant && { grant: sealedGrant(some.grant) }),
    ...(some.watch && {
      watch: {
        ...some.watch,
        ...(some.watch.secret && { secret: Redacted.make(some.watch.secret) }),
      },
    }),
  }) as unknown as stored.Local;
const show = ({ grant, watch, ...rest }: stored.Local): Local => ({
  ...rest,
  ...(grant && { grant: openGrant(grant) }),
  ...(watch && {
    watch: { ...watch, secret: watch.secret && Redacted.value(watch.secret) },
  }),
});
/** Works on the copy that a test holds, and shows it there. */
const on = <A, E, R>(a: Local, work: (real: stored.Local) => Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const real = hide(a);
    return Effect.ensuring(
      work(real),
      Effect.sync(() => Object.assign(a, show(real))),
    );
  });
export const newAccount = (
  owner: string,
  provider: Provider,
  email: string,
  grant?: Grant,
  organization: string | null = null,
): Local => {
  const id = AccountId.make(randomUUID());
  const made = accounts.newAccount({ id, owner, provider, email, organization });
  const { watch: _none, missed: _never, ...rest } = made;
  return { ...rest, demo: !grant, grant };
};
const m = (id: string) => MessageId.make(id);
const messageOf = (row: Message | Detail) => row as unknown as stored.Kept;
const sendOf = (s: Submission) => s as unknown as stored.Submission;
type Begun = Omit<stored.Connecting, "verifier" | "accountId"> & {
  verifier: string;
  accountId?: string | undefined;
};
type Parts = Layer.Success<ReturnType<typeof stores.storeLayer>>;
type OpenOptions = { url: string; key: Buffer; pool?: number; file?: string };

export class Store {
  runtime: ManagedRuntime.ManagedRuntime<Parts, unknown>;
  context: Context.Context<Parts>;
  /** The database without the store. */
  db: stores.Database["Service"]["promises"];
  real: stores.Store["Service"];
  constructor(runtime: Store["runtime"], context: Store["context"]) {
    this.runtime = runtime;
    this.context = context;
    this.db = Context.get(context, stores.Database).promises;
    this.real = Context.get(context, stores.Store);
  }
  static async open({ key, ...place }: OpenOptions) {
    const runtime = ManagedRuntime.make(stores.storeLayer({ ...place, key: Redacted.make(key) }));
    return new Store(runtime, await runtime.context());
  }
  run<A, E>(work: Effect.Effect<A, E, Parts>) {
    return this.runtime.runPromise(work);
  }
  close() {
    return this.runtime.dispose();
  }
  async accounts(who?: Who) {
    return (await this.run(who ? this.real.accounts(who) : this.real.everyAccount)).map(show);
  }
  async account(who: Who, id: string) {
    return show(await this.run(this.real.account(who, AccountId.make(id))));
  }
  insert(a: Local) {
    return this.run(this.real.insert(hide(a)));
  }
  change(a: Local, fields: Some<Local> | ((now: Local) => Some<Local>)) {
    const hidden =
      typeof fields === "function" ? (now: stored.Local) => hide(fields(show(now))) : hide(fields);
    return this.run(on(a, (real) => this.real.change(real, hidden)));
  }
  remove(a: Local) {
    return this.run(this.real.remove(hide(a)));
  }
  /** Holds the mailbox until `release`. */
  async claim(who: Who, id: string) {
    const scope = await this.run(Scope.make());
    const a = await this.run(Scope.provide(this.real.claim(who, AccountId.make(id)), scope));
    return { a: show(a), release: () => this.run(Scope.close(scope, Exit.void)) };
  }
  put(a: Local, row: Message | Detail) {
    return this.run(this.real.put(hide(a), messageOf(row)));
  }
  drop(a: Local, id: string) {
    return this.run(this.real.drop(hide(a), m(id)));
  }
  doubt(a: Local, rows: Message[]) {
    return this.run(this.real.doubt(hide(a), rows as unknown as stored.Summary[]));
  }
  find(a: Local, id: string) {
    return this.run(this.real.find(hide(a), m(id)));
  }
  get(a: Local, id: string) {
    return this.run(this.real.get(hide(a), m(id)));
  }
  list(a: Local) {
    return this.run(this.real.list(hide(a)));
  }
  pending(a: Local) {
    return this.run(this.real.pending(hide(a)));
  }
  submission(a: Local, key: string) {
    return this.run(this.real.submission(hide(a), SendKey.make(key)));
  }
  reserve(a: Local, s: Submission) {
    return this.run(this.real.reserve(hide(a), sendOf(s)));
  }
  record(a: Local, s: Submission) {
    return this.run(this.real.record(hide(a), sendOf(s)));
  }
  begin(state: string, { verifier, accountId, ...rest }: Begun) {
    const about = {
      ...rest,
      verifier: Redacted.make(verifier),
      accountId: accountId as AccountId | undefined,
    };
    return this.run(this.real.begin(state, about));
  }
  async finish(state: string) {
    const p = await this.run(this.real.finish(state));
    return p && { ...p, verifier: Redacted.value(p.verifier) };
  }
  search(
    who: Who,
    query: { [K in keyof Search]?: (K extends "accountId" ? string : Search[K]) | undefined },
  ) {
    const asked = Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== undefined),
    );
    return this.run(this.real.search(who, asked as Search));
  }
  /** Gives somebody two sample mailboxes. */
  seed(owner: string, organization: string | null = null) {
    return this.run(this.real.transaction(sample.seed(this.real, owner, organization)));
  }
}

/** The settings that a server reads. A test may change them while it runs. */
const partsOf = (db: Store, config: Config) => {
  const hidden = (p: Provider) => {
    const client = config.clients[p];
    return client && { id: client.id, secret: Redacted.make(client.secret) };
  };
  const setup = {
    origin: config.origin,
    get push() {
      return config.push ?? {};
    },
    get clients() {
      const gmail = hidden("gmail"),
        outlook = hidden("outlook");
      return { ...(gmail && { gmail }), ...(outlook && { outlook }) };
    },
  };
  const fetched: typeof fetch = (url, init) => (config.fetch ?? globalThis.fetch)(url, init);
  return services({ setup, fetch: fetched }).pipe(
    Layer.provideMerge(Layer.succeedContext(db.context)),
  );
};
type Services = Layer.Success<ReturnType<typeof partsOf>>;

export class Authorization {
  config: Config;
  runtime: ManagedRuntime.ManagedRuntime<Services, unknown>;
  constructor(db: Store, config: Config, watching: Layer.Layer<never> = Layer.empty) {
    this.config = config;
    this.runtime = ManagedRuntime.make(Layer.provideMerge(partsOf(db, config), watching));
  }
  run<A, E>(work: Effect.Effect<A, E, Services>) {
    return this.runtime.runPromise(work);
  }
  begin(
    owner: string,
    provider: Provider,
    browser: string,
    organization: string | null = null,
    id?: string,
  ) {
    const accountId = id === undefined ? undefined : AccountId.make(id);
    return this.run(
      Auth.use((auth) => auth.begin({ owner }, { provider, browser, organization, accountId })),
    );
  }
  async finish(owner: string, provider: Provider, browser: string, url: URL) {
    const found = await this.run(
      Auth.use((auth) => auth.finish({ owner }, provider, browser, url)),
    );
    return { ...found, grant: openGrant(found.grant) };
  }
  async exchange(provider: Provider, params: Record<string, string>) {
    return openGrant(await this.run(Auth.use((auth) => auth.exchange(provider, params))));
  }
  async token(a: Local) {
    return Redacted.value(await this.run(on(a, (real) => Auth.use((auth) => auth.token(real)))));
  }
}
type Found = {
  email: string;
  grant: Grant;
  organization?: string | null;
  accountId?: string | undefined;
};

export class Service {
  db: Store;
  auth: Authorization;
  /** What runs here without a request. */
  backgrounds: Background["Service"][] = [];
  /** `watching` hears what the server logs and traces. */
  constructor(db: Store, config: Config, watching?: Layer.Layer<never>) {
    this.db = db;
    this.auth = new Authorization(db, config, watching);
  }
  work<A, E>(work: Effect.Effect<A, E, Services>) {
    return this.auth.run(work);
  }
  async attach(who: Who, provider: Provider, { grant, accountId, ...rest }: Found) {
    const found = {
      ...rest,
      grant: sealedGrant(grant),
      accountId: accountId as AccountId | undefined,
    };
    return show(await this.work(Mailboxes.use((all) => all.attach(who, provider, found))));
  }
  run(who: Who, id: string, name: string, input: unknown) {
    // As it comes over HTTP, where nothing is `undefined`.
    return this.work(run({ who }, id, name, JSON.parse(JSON.stringify(input))));
  }
  sync(a: Local) {
    return this.work(on(a, (real) => Mailboxes.use((all) => all.sync(real))));
  }
  /** Joins the queue of this account at once. To ask for anything first could let the next caller go ahead. */
  serial<T>({ id, owner, organization }: Local, work: () => Promise<T>) {
    const who = { owner, organizations: organization ? [organization] : [] };
    return this.work(
      Mailboxes.use((all) =>
        all.alone(who, AccountId.make(id), () => Effect.promise(() => work())),
      ),
    );
  }
  isBusy(id: string) {
    return this.work(Mailboxes.use((all) => all.isBusy(AccountId.make(id))));
  }
  /** Until nothing runs that a notification or a sign-in began. */
  async idle() {
    for (const { idle } of this.backgrounds) await this.work(idle);
  }
  adapter(a: Local) {
    const box = <A, E>(
      ask: (
        box: Effect.Success<ReturnType<Mailboxes["Service"]["mailbox"]>>,
      ) => Effect.Effect<A, E, Services>,
    ) => this.work(on(a, (real) => Mailboxes.use((all) => Effect.flatMap(all.mailbox(real), ask))));
    return {
      request: (path: string) => box(({ remote }) => remote.request(path)),
      metadata: (id: string) => box((b) => b.metadata(m(id))),
      update: (row: Message, x: Action) =>
        box((b) => b.update(row as unknown as stored.Summary, x)),
      sync: () => box((b) => b.sync),
      renewWatch: () => box(({ remote }) => renewWatch(remote)),
      unsubscribe: () => box(({ remote }) => unsubscribe(remote)),
    };
  }
}
/** The accounts that a notification of Outlook is about. */
export const watchedBy = (all: Local[], event: { subscriptionId: string; clientState: string }) => {
  const found = accounts.watchedBy(all.map(hide), event).map((a) => a.id);
  return all.filter((a) => found.includes(a.id));
};
/** Loads one file into a draft of Outlook. */
export const uploadToGraph = (mail: Service, a: Local, path: string, file: FilePart) =>
  mail.work(
    on(a, (real) =>
      Remotes.use((all) =>
        Effect.flatMap(all.of(real), (remote) => graph(remote).upload(path, file as FileOf)),
      ),
    ),
  );

type FileOf = Parameters<ReturnType<typeof graph>["upload"]>[1];
type Pretended = { readonly people: PeopleShape };
const builtBackground = (people?: Pretended) => {
  const layer = people
    ? Layer.provide(backgroundLayer, Layer.succeed(People, people.people))
    : backgroundOfSamples;
  return Layer.buildWithScope(layer, Scope.makeUnsafe());
};
/** One person who has the owner key. */
export async function justMe(options: JustMe): Promise<Pretended> {
  const layer = layerJustMe(options);
  return {
    people: Context.get(
      await Effect.runPromise(Layer.buildWithScope(layer, Scope.makeUnsafe())),
      People,
    ),
  };
}
export async function backgroundSync(mail: Service, people: Pretended) {
  const background = Context.get(await mail.work(builtBackground(people)), Background);
  mail.backgrounds.push(background);
  return { poll: () => mail.work(background.poll) };
}
export async function appFor(mail: Service, people?: Pretended) {
  const context = await mail.work(builtBackground(people));
  mail.backgrounds.push(Context.get(context, Background));
  const { routes, answer } = await mail.work(
    Effect.provideContext(makeServer(people?.people), context),
  );
  const services = await mail.auth.runtime.context();
  return {
    routes,
    /** As a program over HTTP sees it. */
    answer: (request: Request) =>
      Effect.provideContext(answer(request), Context.merge(services, context)),
    request: (url: string, init?: RequestInit) =>
      mail.work(
        Effect.provideContext(answer(new Request(new URL(url, "http://localhost"), init)), context),
      ),
  };
}
type Before = Pick<Message, "internetId" | "references">;
export const mime = (d: Draft, parent?: Before, prior?: Before) =>
  Effect.runPromise(
    mimes.mime(
      { ...d, draftId: d.draftId as DraftId, parent: d.parent as MessageId } as never,
      parent,
      prior,
    ),
  );
export const readMime = (raw: string) => Effect.runPromise(mimes.readMime(raw));
