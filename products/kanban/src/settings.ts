/** Everything that the environment says, read once when the server starts. */
import { settings, SettingsWrong } from "@agent-kit/product/effect";
import { Config, Effect, Option, Schema } from "effect";

const text = (name: string) => Config.option(Config.String(name));
const pool = Schema.NumberFromString.check(
  Schema.isInt({ message: "It is a number of connections, such as 5" }),
  Schema.isGreaterThan(0, {
    message: "It is a number of connections, such as 5",
  }),
);
const read = settings({
  port: Config.Port("PORT").pipe(Config.withDefault(4610)),
  origin: Config.option(Config.URL("ORIGIN")),
  host: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  managed: text("KANBAN_MANAGED"),
  ownerKey: Config.option(Config.Redacted("OWNER_KEY")),
  accessUrl: text("AGENT_ACCESS_URL"),
  accessId: text("AGENT_ACCESS_ID"),
  accessSecret: Config.option(Config.Redacted("AGENT_ACCESS_SECRET")),
  pool: Config.schema(pool, "DATABASE_POOL").pipe(Config.withDefault(5)),
  databaseUrl: Config.option(Config.Redacted("DATABASE_URL")),
  file: text("KANBAN_DB"),
  sqliteFile: text("SQLITE_FILE"),
});

/** `demo` fills an empty board. */
export const readSettings = Effect.fnUntraced(function* (demo: boolean) {
  const { origin, managed, accessUrl, accessId, accessSecret, ...rest } =
    yield* read();
  const hasAccess =
    Option.isSome(accessUrl) &&
    Option.isSome(accessId) &&
    Option.isSome(accessSecret);
  // For who wants no server at all rather than one for a single person.
  if (Option.contains(managed, "1") && (!hasAccess || demo))
    return yield* new SettingsWrong({
      message: "Managed Kanban requires Agent Access",
      names: ["KANBAN_MANAGED"],
    });
  // An empty one is one that is not set, as in a `.env` file that nobody filled in.
  const isAlone = !Object.entries(process.env).some(
    ([name, value]) => value && /^(AGENT_ACCESS|HOST_APP)_/.test(name),
  );
  return {
    ...rest,
    origin: Option.match(origin, {
      onNone: () => "http://localhost:" + rest.port,
      onSome: (url) => url.origin,
    }),
    /** Nobody said who the people are, so whoever started it is the only one. */
    needsKey: isAlone && Option.isNone(rest.ownerKey),
  };
});
