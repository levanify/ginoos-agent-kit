/** Everything that Kit is told from outside. `docs/installation.md` explains it. */
import { SettingsWrong, settings } from "@agent-kit/product/effect";
import { Config, Effect, Option, Redacted, Result } from "effect";
import { endpoint } from "./address.ts";

/** What earlier versions read. Left in place they would look as if they still decided something. */
const GONE = /^(?:[A-Z]+_MCP|KIT_SITES_PUBLISH|KIT_TIMELINE_DB|KIT_TIMELINE_KEYS)$/;
const ACCESS = ["AGENT_ACCESS_URL", "AGENT_ACCESS_ID", "AGENT_ACCESS_SECRET"] as const;

const text = (name: string) => Config.withDefault(Config.String(name), "");
const secret = (name: string) => Config.option(Config.Redacted(name));
const read = settings({
  port: Config.Port("PORT").pipe(Config.withDefault(4600)),
  host: Config.withDefault(Config.String("KIT_BIND"), "127.0.0.1"),
  origin: text("KIT_ORIGIN"),
  limit: Config.Finite("KIT_MAX_IN_FLIGHT").pipe(Config.withDefault(64)),
  keys: secret("KIT_REFERENCE_KEYS"),
  accessUrl: text("AGENT_ACCESS_URL"),
  accessId: text("AGENT_ACCESS_ID"),
  accessSecret: secret("AGENT_ACCESS_SECRET"),
});

export type Env = Readonly<Record<string, string | undefined>>;
export interface Settings {
  readonly port: number;
  readonly host: string;
  /** Of Kit, without a path. */
  readonly origin: string;
  /** The MCP address, for which Agent Access gives tokens. */
  readonly resource: string;
  /** Requests of one organization at the same time. */
  readonly limit: number;
  /** For links between products. None: there are no links. The first makes them, the others only open them. */
  readonly keys: readonly Redacted.Redacted[];
  readonly access: {
    readonly url: string;
    readonly id: string;
    readonly secret: Redacted.Redacted;
  };
}

export const readSettings = Effect.fn("readSettings")(function* (
  env: Env = process.env,
): Effect.fn.Return<Settings, SettingsWrong> {
  const wrong = (names: readonly string[], message: string) =>
    new SettingsWrong({ names, message });
  const gone = Object.keys(env).filter((name) => GONE.test(name) && env[name]);
  if (gone.length)
    return yield* wrong(
      gone,
      `${new Intl.ListFormat("en").format(gone)}: not read any more. Remove it. Agent Access knows the products now, and who may use them: agent-access permit`,
    );
  const missing = ACCESS.filter((name) => !env[name]);
  if (missing.length === ACCESS.length)
    return yield* wrong(missing, "Register Kit with Agent Access first: agent-access connect kit");
  if (missing.length)
    return yield* wrong(missing, `Set ${missing.join(" and ")} too, or none of the three.`);

  const { port, host, origin, limit, accessUrl, accessId, ...secrets } = yield* read(env);
  const url = accessUrl.replace(/\/+$/, "");
  const isOrigin = (address: string) =>
    URL.canParse(address) && new URL(address).origin === address;
  if (!isOrigin(origin) || !isOrigin(url))
    return yield* wrong(
      ["KIT_ORIGIN", "AGENT_ACCESS_URL"],
      "KIT_ORIGIN and AGENT_ACCESS_URL are origins without paths, such as https://kit.example.com",
    );
  const addressOf = (name: string, address: string) =>
    Effect.fromResult(
      Result.mapError(endpoint(address), (why) => wrong([name], `${name}: ${why}`)),
    );
  yield* addressOf("AGENT_ACCESS_URL", `${url}/`);
  const resource = yield* addressOf("KIT_ORIGIN", `${origin}/mcp`);
  if (!Number.isSafeInteger(limit) || limit < 1)
    return yield* wrong(["KIT_MAX_IN_FLIGHT"], "Invalid KIT_MAX_IN_FLIGHT");

  const keys = Option.match(secrets.keys, {
    onNone: () => [],
    onSome: (all) => Redacted.value(all).split(","),
  });
  if (!keys.every((key) => /^[a-fA-F0-9]{64}$/.test(key)))
    return yield* wrong(["KIT_REFERENCE_KEYS"], "KIT_REFERENCE_KEYS requires 32-byte hex keys");
  if (keys.length > 4)
    return yield* wrong(["KIT_REFERENCE_KEYS"], "KIT_REFERENCE_KEYS: at most four reference keys");
  const accessSecret = Option.getOrElse(secrets.accessSecret, () => Redacted.make(""));
  return {
    ...{ port, host, origin, resource, limit, keys: keys.map((key) => Redacted.make(key)) },
    access: { url, id: accessId, secret: accessSecret },
  };
});
