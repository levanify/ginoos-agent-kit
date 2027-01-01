// How a person lets Agent Mail into a mailbox, and how it stays let in.
import { createHash } from "node:crypto";
import { Clock, Context, Effect, Layer, RcMap, Redacted, Schema, Semaphore } from "effect";
import * as oauth from "oauth4webapi";
import type { Who } from "./accounts.ts";
import { accessEnded, notSetUp, type RemoteFailure, signInFailed } from "./failures.ts";
import type { AccountId } from "./inputs.ts";
import { numeric, Outside, parsed } from "./outside.ts";
import { Setup } from "./setup.ts";
import { type DatabaseError, Store } from "./store.ts";
import type { Grant, Local } from "./stored.ts";
import type { Provider } from "./types.ts";

const Tokens = Schema.Struct({
  access_token: Schema.String.check(Schema.isMinLength(1)),
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(numeric),
  scope: Schema.optional(Schema.String),
});
const maybe = Schema.optional(Schema.NullOr(Schema.String));
const Identity = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  ...{ email: maybe, mail: maybe, userPrincipalName: maybe },
});
const gmail = "https://www.googleapis.com/auth/gmail.modify";
const ms = "https://login.microsoftonline.com/common/oauth2/v2.0";
const services = {
  gmail: {
    issuer: "https://accounts.google.com",
    authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint: "https://oauth2.googleapis.com/token",
    scope: gmail + " https://www.googleapis.com/auth/userinfo.email",
    needed: [gmail],
    identity: "https://www.googleapis.com/oauth2/v2/userinfo",
    asks: { access_type: "offline", prompt: "consent select_account" },
  },
  outlook: {
    issuer: "https://login.microsoftonline.com/common/v2.0",
    authorization_endpoint: ms + "/authorize",
    token_endpoint: ms + "/token",
    scope: "offline_access User.Read Mail.ReadWrite Mail.Send",
    needed: ["mail.readwrite", "mail.send"],
    identity: "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName",
    asks: { prompt: "select_account" },
  },
};
/** The answer as JSON. One in another shape means that we are not let in. */
const read = <A>(schema: Schema.ConstraintDecoder<A>, text: string) =>
  Effect.flatMap(parsed(text), (json) =>
    Effect.mapError(Schema.decodeUnknownEffect(schema)(json), accessEnded),
  );
type Begin = {
  readonly provider: Provider;
  /** The cookie of the browser that has to come back. */
  readonly browser: string;
  readonly organization?: string | null;
  /** When it has to be the mailbox that they had. */
  readonly accountId?: AccountId | undefined;
};

type Renewal = { readonly lane: Semaphore.Semaphore; failed?: RemoteFailure | DatabaseError };

export class Authorization extends Context.Service<Authorization>()(
  "agent-mail-sdk/oauth/Authorization",
  {
    make: Effect.gen(function* () {
      const store = yield* Store,
        outside = yield* Outside,
        setup = yield* Setup;
      /** Whoever needs new access for an account now. It is forgotten when nobody does. */
      const lanes = yield* RcMap.make({
        lookup: (_: AccountId) => Effect.map(Semaphore.make(1), (lane): Renewal => ({ lane })),
      });

      /** The address at the provider where the person says yes. */
      const begin = Effect.fn("Authorization.begin")(function* (
        { owner }: Pick<Who, "owner">,
        asked: Begin,
      ) {
        const { provider, browser, organization = null, accountId } = asked;
        const client = setup.clients[provider];
        if (!client) return yield* notSetUp();
        const svc = services[provider];
        const state = yield* Effect.sync(oauth.generateRandomState),
          verifier = yield* Effect.sync(oauth.generateRandomCodeVerifier);
        const expires = (yield* Clock.currentTimeMillis) + 600000;
        const about = { owner, provider, verifier: Redacted.make(verifier), browser };
        yield* store.begin(state, { ...about, organization, accountId, expires });
        const url = new URL(svc.authorization_endpoint);
        url.search = new URLSearchParams({
          client_id: client.id,
          redirect_uri: setup.origin + "/oauth/" + provider,
          response_type: "code",
          scope: svc.scope,
          state,
          code_challenge_method: "S256",
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          ...svc.asks,
        }).toString();
        return { url: url.href };
      });

      /** Asks for new access. `subject` is empty, because the provider does not say it here. */
      const exchange = Effect.fn("Authorization.exchange")(function* (
        provider: Provider,
        params: Record<string, string>,
      ) {
        const client = setup.clients[provider],
          svc = services[provider];
        if (!client) return yield* accessEnded();
        const body = new URLSearchParams({
          ...params,
          client_id: client.id,
          client_secret: Redacted.value(client.secret),
        });
        const res = yield* outside.ask(new URL(svc.token_endpoint), {
          method: "POST",
          body,
          seconds: 15,
        });
        if (res.status >= 500 || res.status === 429) return yield* signInFailed();
        if (!res.ok) return yield* accessEnded();
        const data = yield* read(Tokens, res.text);
        const scopes = (data.scope ?? svc.scope)
          .toLowerCase()
          .split(" ")
          .map((s) => s.replace("https://graph.microsoft.com/", ""));
        const refresh = data.refresh_token || params.refresh_token;
        if (!refresh || !svc.needed.every((s) => scopes.includes(s))) return yield* accessEnded();
        return {
          access: Redacted.make(data.access_token),
          refresh: Redacted.make(refresh),
          expires: (yield* Clock.currentTimeMillis) + (data.expires_in || 3600) * 1000,
          subject: "",
        } satisfies Grant;
      });

      /** The browser came back from the provider with a code. Only the one that left with it can use it, and only once. */
      const finish = Effect.fn("Authorization.finish")(function* (
        { owner }: Pick<Who, "owner">,
        provider: Provider,
        browser: string,
        url: URL,
      ) {
        const state = url.searchParams.get("state") ?? "";
        const p = yield* store.finish(state),
          now = yield* Clock.currentTimeMillis;
        const isTheirs =
          p?.provider === provider && p.owner === owner && !!browser && browser === p.browser;
        const client = setup.clients[provider],
          svc = services[provider];
        if (!p || !isTheirs || p.expires < now || !client) return yield* accessEnded();
        const params = yield* Effect.try({
          try: () => oauth.validateAuthResponse(svc, { client_id: client.id }, url, state),
          catch: accessEnded,
        });
        const code = params.get("code");
        if (!code) return yield* accessEnded();
        const grant = yield* exchange(provider, {
          grant_type: "authorization_code",
          code,
          redirect_uri: setup.origin + "/oauth/" + provider,
          code_verifier: Redacted.value(p.verifier),
        });
        const headers = { Authorization: "Bearer " + Redacted.value(grant.access) };
        const info = yield* outside.ask(new URL(svc.identity), { headers, seconds: 15 });
        if (!info.ok) return yield* accessEnded();
        const data = yield* read(Identity, info.text),
          email = data.email || data.mail || data.userPrincipalName;
        if (!email) return yield* accessEnded();
        const { accountId, organization } = p;
        return { email, grant: { ...grant, subject: data.id }, accountId, organization };
      });

      const renew = Effect.fn("Authorization.renew")(function* (
        a: Local,
        { refresh, subject }: Grant,
      ) {
        const asked = { grant_type: "refresh_token", refresh_token: Redacted.value(refresh) };
        const fresh = { ...(yield* exchange(a.provider, asked)), subject };
        // Somebody may have connected the mailbox again meanwhile, and that access is the one to keep.
        yield* store.change(a, ({ grant: now }) => ({
          grant: now && Redacted.value(now.refresh) !== Redacted.value(refresh) ? now : fresh,
        }));
      }, Effect.uninterruptible);
      /**
       * A provider may end the access when the same refresh token comes twice, so requests that need a new token at the
       * same moment share one renewal, also one that fails. Other servers cannot ask meanwhile, because they have not
       * claimed the account.
       */
      const token = Effect.fn("Authorization.token")(function* (a: Local) {
        const old = Effect.map(
          Clock.currentTimeMillis,
          (now) => !a.grant || a.grant.expires < now + 60000,
        );
        if (yield* old) {
          const shared = yield* RcMap.get(lanes, a.id);
          yield* shared.lane.withPermit(
            Effect.gen(function* () {
              if (!a.grant) return yield* accessEnded();
              if (!(yield* old)) return;
              if (shared.failed) return yield* shared.failed;
              yield* Effect.tapError(renew(a, a.grant), (error) =>
                Effect.sync(() => (shared.failed = error)),
              );
            }),
          );
        }
        return a.grant?.access ?? (yield* accessEnded());
      }, Effect.scoped);
      return { begin, finish, exchange, token };
    }),
  },
) {}
export const authorizationLayer = Layer.effect(Authorization, Authorization.make);
