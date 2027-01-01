// What the page and the SDK can ask for, and what the providers tell us. Every input is checked here.
import type { Identity } from "@agent-access/client/effect";
import { Effect, Result, type Schema } from "effect";
import { publicAccount, type Who, watchedBy, whoIs } from "./accounts.ts";
import { Background } from "./background.ts";
import { seed } from "./demo.ts";
import { chooseOrganization, missing, otherOrganization, type Said } from "./failures.ts";
import * as inputs from "./inputs.ts";
import { Mailboxes } from "./mailbox.ts";
import { isFromGoogle } from "./notifications.ts";
import { Authorization } from "./oauth.ts";
import { parsed } from "./outside.ts";
import type { Trouble } from "./remote.ts";
import { Setup } from "./setup.ts";
import { Store } from "./store.ts";
import type { Local } from "./stored.ts";
import type { Overview } from "./types.ts";

type Membership = { readonly id: string; readonly name: string };
/** Who asks, and with which browser. */
export type By = {
  readonly who: Who;
  readonly organizations: readonly Membership[];
  readonly browser: string;
};
/** Without a person it is a browser that looks at sample mail. */
export const byOf = (browser: string, person?: Identity | null): By => ({
  who: person ? whoIs(person) : { owner: browser, organizations: [] },
  organizations: person?.organizations ?? [],
  browser,
});
/** What every action works with. */
export type Needs = Authorization | Background | Mailboxes | Setup | Store;
export type Failed = Trouble | Said;
const taken = <A>(schema: Schema.ConstraintDecoder<A>, input: unknown) =>
  Effect.fromResult(inputs.take(schema)(input));

export const overview = Effect.fn("Mail.overview")(function* (
  { who, organizations }: By,
  demo: boolean,
) {
  const store = yield* Store,
    { clients } = yield* Setup;
  const accounts = yield* store.accounts(who);
  const counts: Record<string, number> = {},
    pending: Overview["pending"] = [];
  const count = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  for (const a of accounts) {
    for (const m of yield* store.list(a)) {
      if (m.folder === "inbox" && m.unread) {
        count("inbox");
        count(a.id);
      }
      if (m.folder === "drafts") count("drafts");
    }
    for (const s of yield* store.pending(a)) pending.push({ ...s, accountId: a.id });
  }
  return {
    accounts: accounts.map(publicAccount),
    pending,
    counts,
    demo,
    providers: inputs.Provider.literals.filter((p) => clients[p]),
    organizations: organizations.map(({ id, name }) => ({ id, name })),
  } satisfies Overview;
});

/** What a new mailbox is connected for. A person in several organizations has to say it. */
function belongs(organizations: readonly Membership[], asked: string | undefined) {
  if (asked === undefined)
    return organizations.length > 1
      ? Result.fail(chooseOrganization())
      : Result.succeed(organizations[0]?.id ?? null);
  return organizations.some((o) => o.id === asked)
    ? Result.succeed(asked)
    : Result.fail(otherOrganization());
}
export const connect = Effect.fn("Mail.connect")(function* (
  { who, browser, organizations }: By,
  input: unknown,
) {
  const store = yield* Store,
    auth = yield* Authorization;
  const { provider, accountId, organization: asked } = yield* taken(inputs.Connect, input);
  // To connect a mailbox again changes nothing about whose it is.
  const organization = accountId
    ? (yield* store.account(who, accountId)).organization
    : yield* Effect.fromResult(belongs(organizations, asked));
  return yield* auth.begin(who, { provider, browser, organization, accountId });
});
/** The browser comes back from the provider. */
export const connected = Effect.fn("Mail.connected")(function* (
  { who, browser }: By,
  name: string,
  url: URL,
) {
  const auth = yield* Authorization,
    mailboxes = yield* Mailboxes,
    background = yield* Background;
  const provider = yield* taken(inputs.Provider, name);
  const found = yield* auth.finish(who, provider, browser, url);
  const a = yield* mailboxes.attach(who, provider, found);
  yield* background.begin(who, a.id);
});
export const find = Effect.fn("Mail.find")(function* ({ who }: By, input: unknown) {
  const mailboxes = yield* Mailboxes;
  const { term, accountId } = yield* taken(inputs.Find, input);
  return yield* mailboxes.find(who, term, accountId);
});
const takeSearch = inputs.take(inputs.Search, "error");
export const search = Effect.fn("Mail.search")(function* ({ who }: By, input: unknown) {
  const store = yield* Store;
  const query = yield* Effect.fromResult(takeSearch(input));
  return yield* store.search(who, query);
});

type Mail = Mailboxes["Service"] & { readonly store: Store["Service"] };
type Answer = Effect.Effect<unknown, Trouble | Said>;
type Operation = (mail: Mail, a: Local, input: unknown) => Answer;
const on =
  <A>(
    schema: Schema.ConstraintDecoder<A>,
    run: (mail: Mail, a: Local, input: A) => Answer,
  ): Operation =>
  (mail, a, input) =>
    Effect.flatMap(taken(schema, input), (known) => run(mail, a, known));
const done = { ok: true };
/** What `account(id)` of the SDK can ask for. */
export const operations = {
  sync: (mail, a) => mail.sync(a),
  settings: on(inputs.Settings, ({ store }, a, wanted) =>
    Effect.map(store.change(a, wanted), () => publicAccount(a)),
  ),
  disconnect: (mail, a) => Effect.as(mail.disconnect(a), done),
  open: on(inputs.Open, (mail, a, { messageId }) => mail.open(a, messageId)),
  thread: on(inputs.Thread, (mail, a, { thread }) => mail.thread(a, thread)),
  draft: on(inputs.Draft, (mail, a, draft) => mail.save(a, draft)),
  discard: on(inputs.Version, (mail, a, reviewed) => Effect.as(mail.discard(a, reviewed), done)),
  send: on(inputs.Send, (mail, a, { key, ...reviewed }) => mail.submit(a, key, reviewed)),
  status: on(inputs.Status, (mail, a, { key }) => mail.status(a, key)),
  update: on(inputs.Update, (mail, a, { ids, action }) => mail.update(a, ids, action)),
} satisfies Record<string, Operation>;
const isOperation = (name: string): name is keyof typeof operations =>
  Object.hasOwn(operations, name);
/** Works with one account. Reads it as theirs, so nobody reaches one of somebody else. */
export const run = Effect.fn("Mail.run")(function* (
  { who }: Pick<By, "who">,
  id: string,
  name: string,
  input: unknown,
) {
  const mailboxes = yield* Mailboxes,
    store = yield* Store;
  yield* Effect.annotateCurrentSpan({ operation: isOperation(name) ? name : "unknown" });
  return yield* mailboxes.alone(who, inputs.AccountId.make(id), (a): Answer =>
    isOperation(name) ? operations[name]({ ...mailboxes, store }, a, input) : missing(),
  );
});

/** What Outlook says. Whoever does not know the secret of an account is not heard. */
export const newsOfOutlook = Effect.fn("Mail.newsOfOutlook")(function* (input: unknown) {
  const store = yield* Store,
    background = yield* Background;
  const { value } = yield* taken(inputs.GraphEvents, input);
  const accounts = yield* store.everyAccount;
  for (const event of value)
    for (const a of watchedBy(accounts, event)) {
      // It ends the subscription soon, so the next sync asks for a new one.
      if (event.lifecycleEvent)
        yield* store.change(a, ({ watch }) =>
          watch && watch.id === a.watch?.id ? { watch: { ...watch, renew: 0 } } : {},
        );
      yield* background.wake(a);
    }
});
/** What Google says. False if it was not Google, or not about our subscription. */
export const newsOfGmail = Effect.fn("Mail.newsOfGmail")(function* <E>(
  authorization: string,
  body: Effect.Effect<unknown, E>,
) {
  const store = yield* Store,
    background = yield* Background,
    { push, origin } = yield* Setup;
  const google = push?.google;
  if (!google || !(yield* isFromGoogle(authorization, origin, google.serviceAccount))) return false;
  const sent = yield* body;
  const { subscription, message } = yield* taken(inputs.PubSub, sent);
  if (subscription !== google.subscription) return false;
  const event = yield* parsed(Buffer.from(message.data, "base64").toString());
  const { emailAddress } = yield* taken(inputs.GmailEvent, event);
  for (const a of yield* store.everyAccount)
    if (a.provider === "gmail" && a.watch && a.email === emailAddress) yield* background.wake(a);
  return true;
});
/** Sample mail for a browser that is here for the first time. */
export const welcome = Effect.fn("Mail.welcome")(function* (browser: string) {
  const store = yield* Store;
  yield* store.transaction(seed(store, browser));
});
/** Where this server is, and which providers tell it of new mail. */
export const facts = Effect.map(Setup, ({ origin, push }) => ({ origin, push }));
/** Whether somebody's real mail is here, or could come. */
export const isLive = Effect.gen(function* () {
  const store = yield* Store,
    { clients } = yield* Setup;
  return Object.keys(clients).length > 0 || (yield* store.everyAccount).some((a) => !a.demo);
});
export { parsed };
