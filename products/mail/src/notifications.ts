// How the providers say that there is new mail, and how we know that it was them.
import { randomBytes } from "node:crypto";
import { Clock, DateTime, Effect, Redacted, Result, Schema } from "effect";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { numeric } from "./outside.ts";
import type { Remote } from "./remote.ts";
import { Setup } from "./setup.ts";

const graphUrl = "https://graph.microsoft.com/v1.0/subscriptions";
const day = 86400000;
const Expiration = Schema.Struct({ expiration: numeric });
const Lease = Schema.Struct({ id: Schema.String, expirationDateTime: Schema.String });
/** Asks the provider to tell us of new mail, a day before it would stop to. A stop waits for the note of what it said. */
export const renewWatch = Effect.fn("Notifications.renewWatch")(function* ({
  a,
  store,
  read,
}: Remote) {
  const { push, origin } = yield* Setup,
    now = yield* Clock.currentTimeMillis;
  if (!push || (a.watch && a.watch.renew > now)) return;
  if (a.provider === "gmail" && push.google) {
    const body = { topicName: push.google.topic };
    const { expiration } = yield* read(Expiration, "/watch", { method: "POST", body });
    yield* store.change(a, {
      watch: { id: a.email, renew: Math.min(expiration - 3600000, now + day) },
    });
  }
  if (a.provider === "outlook" && push.microsoft) {
    const expirationDateTime = DateTime.formatIso(DateTime.makeUnsafe(now + 5 * day));
    const { watch } = a;
    if (watch) {
      const path = graphUrl + "/" + encodeURIComponent(watch.id);
      const longer = yield* read(Lease, path, {
        method: "PATCH",
        body: { expirationDateTime },
      }).pipe(Effect.catchTag("Missing", () => Effect.undefined));
      if (longer) {
        yield* store.change(a, {
          watch: { ...watch, renew: Date.parse(longer.expirationDateTime) - day },
        });
        return;
      }
    }
    const secret = yield* Effect.sync(() => randomBytes(32).toString("hex"));
    const r = yield* read(Lease, graphUrl, {
      method: "POST",
      body: {
        changeType: "created,updated,deleted",
        notificationUrl: origin + "/hooks/outlook",
        lifecycleNotificationUrl: origin + "/hooks/outlook",
        resource: "/me/messages",
        expirationDateTime,
        clientState: secret,
      },
    });
    const renew = Date.parse(r.expirationDateTime) - day;
    yield* store.change(a, { watch: { id: r.id, secret: Redacted.make(secret), renew } });
  }
}, Effect.uninterruptible);
/** Without notifications the mail comes a minute later, and the account says so. */
export const keepWatching = (remote: Remote) =>
  Effect.map(Effect.result(renewWatch(remote)), (watched) => {
    remote.a.pushError = Result.isFailure(watched);
  });
export const unsubscribe = Effect.fn("Notifications.unsubscribe")(function* ({
  a,
  request,
}: Remote) {
  if (!a.watch) return;
  if (a.provider === "gmail") yield* request("/stop", { method: "POST" });
  else yield* request(graphUrl + "/" + encodeURIComponent(a.watch.id), { method: "DELETE" });
});

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
/** Whether Google signed this, for us and as the account that we told it to use. */
export const isFromGoogle = Effect.fn("Notifications.isFromGoogle")(function* (
  header: string,
  origin: string,
  serviceAccount: string,
) {
  const token = header.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return false;
  const verified = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        jwtVerify(token, googleKeys, {
          algorithms: ["RS256"],
          issuer: ["https://accounts.google.com", "accounts.google.com"],
          audience: origin + "/hooks/gmail",
          requiredClaims: ["exp", "iat"],
        }),
      catch: () => "refused" as const,
    }),
  );
  if (verified._tag === "Failure") return false;
  const { email, email_verified } = verified.success.payload;
  return email === serviceAccount && email_verified === true;
});
