// Everything that is read from the environment, and what is refused before the server starts.
import { randomBytes } from "node:crypto";
import { Config, Effect, Redacted, Schema } from "effect";
import type { Client, Push } from "./facts.ts";

/** The server cannot start like this. */
export class WrongSetting extends Schema.TaggedError<
  WrongSetting,
  { readonly brand: unique symbol }
>()("WrongSetting", { message: Schema.String }) {}
const wrong = (message: string) => Effect.fail(new WrongSetting({ message }));

const text = (name: string, otherwise = "") =>
  Config.String(name).pipe(Config.withDefault(otherwise));
const secret = (name: string) => Config.Redacted(name).pipe(Config.withDefault(Redacted.make("")));
const Place = Config.all({ port: text("PORT", "3000"), host: text("HOST", "127.0.0.1") });
const Live = Config.all({
  origin: Config.String("MAIL_ORIGIN").pipe(Config.withDefault(undefined)),
  ownerKey: secret("OWNER_KEY"),
  access: text("AGENT_ACCESS_URL"),
  key: secret("MAIL_KEY"),
  database: secret("DATABASE_URL"),
  pool: text("DATABASE_POOL"),
  sqlite: text("SQLITE_FILE"),
  google: Config.all({ id: text("GOOGLE_CLIENT_ID"), secret: secret("GOOGLE_CLIENT_SECRET") }),
  microsoft: Config.all({
    id: text("MICROSOFT_CLIENT_ID"),
    secret: secret("MICROSOFT_CLIENT_SECRET"),
  }),
  topic: text("GMAIL_TOPIC"),
  subscription: text("GMAIL_SUBSCRIPTION"),
  serviceAccount: text("GMAIL_PUSH_SERVICE_ACCOUNT"),
  graphPush: text("GRAPH_PUSH"),
});
const place = Effect.map(Place, ({ port, host }) => ({ port: Number(port), host }));
const clientOf = (prefix: string, { id, secret }: Client, live: boolean) => {
  const given = Redacted.value(secret) !== "";
  if (!id && !given) return Effect.undefined;
  return id && given && live
    ? Effect.succeed({ id, secret })
    : wrong("Set authentication and both " + prefix + " credentials.");
};
const near = ["localhost", "127.0.0.1"];

/** Sample mail in memory, which is gone when it stops. */
const sample = { live: false as const, url: "memory:" };
const freshKey = Effect.sync(() => Redacted.make(randomBytes(32)));
const real = Effect.gen(function* () {
  const { port, host } = yield* place,
    given = yield* Live;
  const url = URL.parse(given.origin ?? "http://localhost:" + port);
  if (!url)
    return yield* wrong("Set MAIL_ORIGIN to a full address, such as https://mail.example.com.");
  const { origin } = url,
    safe = origin.startsWith("https://");
  const live = !!(Redacted.value(given.ownerKey) || given.access);
  const gmail = yield* clientOf("GOOGLE", given.google, live);
  const outlook = yield* clientOf("MICROSOFT", given.microsoft, live);
  if (live && !safe && !near.includes(url.hostname))
    return yield* wrong("Live mail needs HTTPS outside localhost.");
  const key = Buffer.from(Redacted.value(given.key), "base64");
  if (live && !Redacted.value(given.key))
    return yield* wrong("Set MAIL_KEY to a persistent random 32-byte key in base64.");
  if (live && key.length !== 32)
    return yield* wrong("MAIL_KEY must be a base64-encoded 32-byte key.");
  const { topic, subscription, serviceAccount } = given;
  if (topic && !(subscription && serviceAccount))
    return yield* wrong("Gmail push requires a subscription and service account.");
  const microsoft = given.graphPush === "1";
  if ((topic || microsoft) && !(live && safe))
    return yield* wrong("Use authenticated HTTPS for notifications.");
  if (!live) return { ...sample, port, host, setup: { origin, clients: {} }, key: yield* freshKey };
  const push: Push = {
    ...(topic && { google: { topic, subscription, serviceAccount } }),
    ...(microsoft && { microsoft }),
  };
  return {
    ...{ live: true as const, port, host, key: Redacted.make(key) },
    setup: { origin, push, clients: { ...(gmail && { gmail }), ...(outlook && { outlook }) } },
    /** Empty for the folder `data`. */
    url: given.database,
    ...{ pool: Number(given.pool) || undefined, file: given.sqlite || undefined },
  };
});
/** With MAIL_DEMO nothing else is read, so that a key of a real server cannot reach a demo. */
export const settings = Effect.gen(function* () {
  if ((yield* text("MAIL_DEMO")) !== "1") return yield* real;
  const { port, host } = yield* place;
  return {
    ...sample,
    port,
    host,
    setup: { origin: "http://localhost:" + port, clients: {} },
    key: yield* freshKey,
  };
});
