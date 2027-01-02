/** Settings from the environment. A product reads all of them in one file, once, when it starts. */
import { type Config, ConfigProvider, Data, Effect, Exit, Schema, SchemaIssue } from "effect";

/** Names each setting that is missing or wrong, and never says its value. */
export class SettingsWrong extends Data.TaggedError("SettingsWrong")<{
  readonly message: string;
  readonly names: readonly string[];
}> {}

type Fields = Readonly<Record<string, Config.Config<unknown>>>;
type Values<F extends Fields> = { readonly [Name in keyof F]: Config.Success<F[Name]> };

/**
 *   export const readSettings = settings({
 *     port: Config.Port("PORT").pipe(Config.withDefault(4700)),
 *     ownerKey: Config.option(Config.Redacted("OWNER_KEY")),
 *   });
 *
 * An empty text is the same as none. `env` is for functions that are given their settings.
 */
export const settings =
  <const F extends Fields>(fields: F) =>
  (env?: Readonly<Record<string, string | undefined>>): Effect.Effect<Values<F>, SettingsWrong> =>
    Effect.gen(function* () {
      const values: Record<string, unknown> = {};
      const wrong: { readonly name: string; readonly why: string }[] = [];
      for (const [field, config] of Object.entries(fields)) {
        const exit = yield* Effect.exit(config);
        if (Exit.isSuccess(exit)) values[field] = exit.value;
        else wrong.push(...whyOf(exit, field));
      }
      if (wrong.length)
        return yield* new SettingsWrong({
          message: `Correct these settings:\n${wrong.map(({ name, why }) => `- ${name}: ${why}`).join("\n")}`,
          names: wrong.map(({ name }) => name),
        });
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each field of `F` was read above, or it ended there
      return values as Values<F>;
    }).pipe(
      env ? Effect.provideService(ConfigProvider.ConfigProvider, envOf(env)) : (same) => same,
    );

const envOf = (env: Readonly<Record<string, string | undefined>>) =>
  ConfigProvider.fromEnv({
    env: Object.fromEntries(
      Object.entries(env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
    ),
  });
const says = SchemaIssue.makeFormatterStandardSchemaV1();
function whyOf(exit: Exit.Failure<unknown, Config.ConfigError>, field: string) {
  const error = Exit.findErrorOption(exit);
  const cause = error._tag === "Some" ? error.value.cause : undefined;
  if (!Schema.isSchemaError(cause)) return [{ name: field, why: "It cannot be read" }];
  return says(cause.issue).issues.map(({ path = [], message }) => ({
    name: path.map((part) => String(typeof part === "object" ? part.key : part)).join("_") || field,
    why: message === "Expected string" ? "It is missing" : message,
  }));
}

/** Whether only programs on this computer reach this host. `[::1]` is how an address writes `::1`. */
export const isOnThisComputer = (host: string): boolean =>
  ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);
