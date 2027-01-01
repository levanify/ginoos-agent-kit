import { readFile } from "node:fs/promises";
import { attempt, type Blobs, certain, fault, LibraryFailed, plainBytes } from "@agent-sites/core";
import { AwsClient } from "aws4fetch";
import { Cache, Clock, Effect, Exit, Redacted, Schedule, Schema } from "effect";
import type { S3Account, S3Credentials, S3Options, S3Role } from "./accounts.ts";
import { Away, inTime, isBusy, passing, told } from "./trouble.ts";

/** Something is wrong with the bucket or its keys, and nothing that a caller can do. */
const broken = (message: string) => Effect.die(new Error(message));

export function s3Blobs(
  { bucket, region, endpoint }: S3Options,
  credentials: Effect.Effect<S3Credentials, Away>,
): Blobs["Service"] {
  const base = endpoint
    ? `${endpoint.replace(/\/$/, "")}/${bucket}`
    : `https://${bucket}.s3.${region}.amazonaws.com`;
  const send = Effect.fnUntraced(function* (method: string, key: string, body?: Uint8Array) {
    const path = key.split("/").map(encodeURIComponent).join("/");
    const { accessKeyId, secretAccessKey, sessionToken } = yield* credentials;
    // aws4fetch signs, and retries 429 and 5xx with backoff.
    const client = new AwsClient({
      ...{ accessKeyId, secretAccessKey: Redacted.value(secretAccessKey) },
      ...(sessionToken && { sessionToken: Redacted.value(sessionToken) }),
      ...{ region, service: "s3", retries: 4 },
    });
    const init = { method, body: body ? plainBytes(body) : null };
    const answer = yield* inTime(
      `S3 ${method}`,
      attempt((signal) =>
        client.fetch(`${base}/${path}`, { ...init, signal }).then(whole),
      ).pipe(
        // A connection that was cut. All three methods give the same when they are done twice.
        Effect.retry({ schedule: again, times: 2 }),
        Effect.catchTag("LibraryFailed", lost(`S3 ${method}`)),
      ),
    );
    if (answer.ok || (answer.status === 404 && method !== "PUT")) return answer;
    const why = `S3 ${method} failed with ${answer.status} ${codeIn(answer.bytes)}.`;
    if (isBusy(answer.status)) return yield* new Away({ why });
    return yield* broken(`${why} Check bucket ${bucket}.`);
  });
  const asked = (...input: Parameters<typeof send>) => told(`bucket ${bucket}`, send(...input));
  return {
    put: (key, bytes) => Effect.asVoid(asked("PUT", key, bytes)),
    get: Effect.fnUntraced(function* (key) {
      const { ok, bytes } = yield* asked("GET", key);
      if (ok) return bytes;
      if (codeIn(bytes) === "NoSuchBucket")
        return yield* broken(`S3 bucket ${bucket} does not exist.`);
      return null;
    }),
    delete: (keys) =>
      Effect.forEach(keys, (key) => asked("DELETE", key), { concurrency: 20, discard: true }),
  };
}

/** Without an answer: for a while, or because of a wrong setting. */
const lost = (what: string) => (failed: LibraryFailed) => {
  const code = passing(failed.cause);
  return code ? new Away({ why: `${what} failed with ${code}.` }) : fault(failed);
};

const again = Schedule.jittered(Schedule.exponential("100 millis"));

/** With all of its bytes, so that the limit also holds for those. */
const whole = (response: Response) =>
  response
    .arrayBuffer()
    .then((bytes) => ({ ok: response.ok, status: response.status, bytes: new Uint8Array(bytes) }));

/** Why it refused, as S3 says it. */
const codeIn = (answer: Uint8Array) =>
  /<Code>(\w+)<\/Code>/.exec(new TextDecoder().decode(answer))?.[1] ?? "";

const REFRESH_BEFORE_MS = 5 * 60_000;

/** What AWS answers at the address of a task role. */
const Role = Schema.Struct({
  AccessKeyId: Schema.String,
  SecretAccessKey: Schema.String,
  Token: Schema.optional(Schema.NullOr(Schema.String)),
  Expiration: Schema.String,
});

/** Keys to sign with. Those of a role are asked for once, and again shortly before they end. */
export const awsCredentials = (
  account: S3Account,
): Effect.Effect<Effect.Effect<S3Credentials, Away>> =>
  account.kind === "keys" ? Effect.succeed(Effect.succeed(account.keys)) : roleCredentials(account);

const ROLE = "AWS, asked for the keys of this task,";

interface Lent {
  keys: S3Credentials;
  expires: number;
}

const askRole = Effect.fnUntraced(function* ({ url, token, tokenFile }: S3Role) {
  const authorization = tokenFile
    ? (yield* certain(() => readFile(tokenFile, "utf8"))).trim()
    : token && Redacted.value(token);
  const response = yield* Effect.tryPromise({
    try: (signal) => fetch(url, { headers: authorization ? { authorization } : {}, signal }),
    catch: (cause) => new LibraryFailed({ cause }),
  }).pipe(Effect.catchTag("LibraryFailed", lost(ROLE)));
  if (isBusy(response.status))
    return yield* new Away({ why: `${ROLE} answered with ${response.status}.` });
  if (!response.ok) return yield* broken(`AWS container credentials returned ${response.status}.`);
  const body: unknown = yield* Effect.catchTag(
    attempt(() => response.json()),
    "LibraryFailed",
    lost(ROLE),
  );
  const role = yield* Effect.catchTag(Schema.decodeUnknownEffect(Role)(body), "SchemaError", () =>
    broken(`${ROLE} gave something else.`),
  );
  const keys: S3Credentials = {
    accessKeyId: role.AccessKeyId,
    secretAccessKey: Redacted.make(role.SecretAccessKey),
    ...(role.Token && { sessionToken: Redacted.make(role.Token) }),
  };
  return { keys, expires: Date.parse(role.Expiration) };
});

const soon = Effect.timeoutOrElse({
  duration: "5 seconds",
  orElse: () => new Away({ why: `${ROLE} had no answer within five seconds.` }),
});

const borrow = Effect.fnUntraced(function* (account: S3Role) {
  let last: Lent | undefined;
  const load = Effect.tap(askRole(account), (lent) =>
    Effect.sync(() => {
      last = lent;
    }),
  );
  const clock = yield* Clock.Clock;
  const left = ({ expires }: Lent) => expires - clock.currentTimeMillisUnsafe();
  const roles = yield* Cache.makeWith((_: "role") => soon(load), {
    capacity: 1,
    timeToLive: (exit) =>
      Exit.isSuccess(exit) ? Math.max(0, left(exit.value) - REFRESH_BEFORE_MS) : 0,
  });
  return {
    current: Cache.get(roles, "role"),
    /** Those of before, while they still work. */
    before: () => (last && left(last) > 0 ? last : null),
  };
});

const roleCredentials = (account: S3Role) =>
  Effect.map(borrow(account), ({ current, before }) =>
    Effect.gen(function* () {
      const lent = yield* Effect.exit(current);
      if (Exit.isSuccess(lent)) return lent.value.keys;
      // The endpoint may be down for a moment only.
      return before()?.keys ?? (yield* Effect.failCause(lent.cause));
    }),
  );
