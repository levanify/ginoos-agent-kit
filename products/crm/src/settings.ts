/** Everything that the programs are told from outside. README.md explains each. */
import { databaseSettings } from "@agent-kit/database/effect";
import { settings } from "@agent-kit/product/effect";
import { Config, Option, Schema } from "effect";

const given = <A>(config: Config.Config<A>) =>
  Config.map(Config.option(config), Option.getOrUndefined);
/** An empty one is one that is not set. */
const text = (name: string) =>
  Config.map(given(Config.String(name)), (value) => value || undefined);
const isSafe = (origin: string) =>
  URL.canParse(origin) &&
  new URL(origin).origin === origin &&
  /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin);
const Origin = Schema.String.check(
  Schema.makeFilter<string>(isSafe, {
    message:
      "Set CRM_ORIGIN to a secure address without a path, such as https://crm.example.com",
  }),
);
/** 0 is any port that is free. */
const Port = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65535 }));

/** Where the data is: a server, or a place on this computer. */
const place = {
  database: databaseSettings(""),
  local: text("CRM_DB"),
};
export const readPlace = settings(place);
/** MCP over stdio works for the member whose token this is. */
export const readToken = settings({
  token: Config.Redacted("CRM_TOKEN").pipe(Config.withDefault(undefined)),
});
export const readServer = settings({
  port: Config.schema(
    Schema.FiniteFromString.pipe(Schema.decodeTo(Port)),
    "PORT",
  ).pipe(Config.withDefault(4620)),
  host: text("HOST"),
  origin: given(Config.schema(Origin, "CRM_ORIGIN")),
  /** Of the first member. */
  name: text("CRM_NAME"),
  token: given(Config.Redacted("CRM_TOKEN")),
  /** Any of them says that Agent Access knows the people. Its client reads them, and refuses a part of them. */
  access: Config.map(
    Config.all([
      text("AGENT_ACCESS_URL"),
      text("AGENT_ACCESS_ID"),
      text("AGENT_ACCESS_SECRET"),
    ]),
    (names) => names.some((name) => name !== undefined),
  ),
});
