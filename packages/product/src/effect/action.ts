/** What an action is: one definition from which the MCP tool, the HTTP route and OpenAPI are made. */
import { Effect, Schema } from "effect";
import type { KitItem, KitTool, Scope } from "../contract.ts";
import type { Refusal, RefusalClass } from "./errors.ts";
import { explain, type Problem, problemText } from "./explain.ts";
import { nothing, reading } from "./fields.ts";
import { inputJsonSchema } from "./json-schema.ts";
import { Logs } from "./logs.ts";

/** A part of an answer that a model reads. `data` of a picture is base64. */
export type Part =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image" | "audio"; readonly data: string; readonly mimeType: string }
  | { readonly type: "resource_link"; readonly uri: string; readonly name: string };
/** What an answer brings besides its data. */
export interface Extras {
  /** Pieces of work for the home view of Kit. */
  readonly items?: readonly KitItem[] | undefined;
  /** Whether the panel may offer changes. */
  readonly writable?: boolean | undefined;
  /** More for `_meta` of the tool's result. */
  readonly meta?: Readonly<Record<string, unknown>> | undefined;
  /** What a model reads. Left out: the data as JSON. */
  readonly content?: readonly Part[] | undefined;
  /** `structuredContent` of the tool's result. Left out: the data. `false`: none. */
  readonly structured?: object | false | undefined;
  /** What HTTP sends instead of the data as JSON, such as a picture. */
  readonly file?:
    | {
        readonly type: string;
        readonly bytes: Uint8Array<ArrayBuffer>;
        readonly headers?: Record<string, string>;
      }
    | undefined;
  /** The ID of what it was about, for the list of what agents did. */
  readonly item?: string | undefined;
}
export class Reply<out A> {
  readonly data: A;
  readonly extras: Extras;
  constructor(data: A, extras: Extras) {
    this.data = data;
    this.extras = extras;
  }
}
/** An answer with more than its data: `return reply(note, { writable: true })`. */
export const reply = <A>(data: A, extras: Extras): Reply<A> => new Reply(data, extras);

/** For an answer that has no schema yet. Write one: these are counted. */
export const undescribed = Schema.declare(
  (value): value is object => typeof value === "object" && value !== null,
  { expected: "an object" },
);

type Fields = Schema.Struct.Fields;
/** A strict object of these fields, or a schema of its own. */
type Input = Fields | Schema.Constraint;
export type InputOf<I extends Input> = I extends Schema.Constraint
  ? I["Type"]
  : I extends Fields
    ? Schema.Struct<I>["Type"]
    : never;

/** What an edge needs to know about an action. */
export interface About<Name extends string = string> {
  readonly name: Name;
  readonly title?: string;
  /** An agent chooses the tool by this text. */
  readonly description: string;
  /** What a connection needs for it. `read` changes nothing. */
  readonly scope: Scope;
  /** Below the prefix of the door. `:note` in it is `note` of the input. Left out: HTTP has no route for it. */
  readonly path?: `/${string}`;
  /** Left out: GET for `read`, else POST. */
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Of the body over HTTP. Left out: as much as the app takes. */
  readonly maxBytes?: number;
  /** `false`: only programs have it, over HTTP. */
  readonly tool?: false;
  /** It replaces or removes something that people made. */
  readonly destructive?: boolean;
  /** The same call twice does no more than once. */
  readonly idempotent?: boolean;
  /** Its result opens the panel. */
  readonly opensPanel?: boolean;
  /** Only the panel and the page call it. Models do not see it. */
  readonly hidden?: boolean;
  /** For Miso Agent Stack. `false`: Kit does not offer it. */
  readonly kit?: Omit<KitTool, "v" | "scope"> | false;
  /** Tells agents the schema of the answer too. It is part of the released shape. */
  readonly announced?: boolean;
}
/** What any action can end in, such as the errors of `@miso-agent-stack/database`, so none lists it. */
export type Anywhere = Refusal & { readonly anywhere: true };
type Definition<
  Name extends string,
  I extends Input,
  Answer extends Schema.Constraint,
  Errors extends readonly RefusalClass[],
  R,
> = About<Name> & {
  readonly input: I;
  readonly answer: Answer;
  /** Every refusal that it can give. Wrong input, a missing scope and `Anywhere` need no mention. */
  readonly errors: Errors;
  /** Runs with checked input. What it works with, and who calls, are services. */
  readonly run: (
    input: InputOf<I>,
  ) => Effect.Effect<Answer["Type"] | Reply<Answer["Type"]>, Errors[number]["Type"] | Anywhere, R>;
};

/** Input that does not fit. The edge says it in the words of the product. */
export interface WrongInput {
  readonly _tag: "WrongInput";
  readonly problems: readonly Problem[];
}
export interface Action<out R = never, out Name extends string = string> extends About<Name> {
  readonly method: NonNullable<About["method"]>;
  readonly input: Schema.Constraint;
  readonly answer: Schema.Constraint;
  readonly errors: readonly RefusalClass[];
  /** As the tool list and OpenAPI show it. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** Checks the input before anything else. */
  readonly run: (given: unknown) => Effect.Effect<Reply<unknown>, Refusal | WrongInput, R>;
}

const isSchema = (input: Input): input is Schema.Constraint => Schema.isSchema(input);

/** Names in an answer can come from a person, so the log usually has only how many places are wrong. */
const notAsDescribed = Effect.fnUntraced(function* (name: string, problems: readonly Problem[]) {
  const what = `The answer of ${name} is not as described`;
  if ((yield* Logs) === "whole")
    return yield* Effect.logWarning(`${what}: ${problemText(problems)}`);
  const count = problems.reduce((sum, { more = 1 }) => sum + more, 0);
  return yield* Effect.logWarning(
    `${what} in ${count} places. contractCases in a test says which.`,
  );
});
/** One thing that a person or an agent can do. */
export function action<
  const Name extends string,
  const I extends Input,
  Answer extends Schema.Constraint,
  const Errors extends readonly RefusalClass[],
  R = never,
>(given: Definition<Name, I, Answer, Errors, R>): Action<R, Name> {
  const input: Schema.Constraint = isSchema(given.input)
    ? given.input
    : Object.keys(given.input).length === 0
      ? nothing
      : Schema.Struct(given.input as Fields);
  type Decoder = Schema.ConstraintDecoder<unknown>;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inputs need no services, which `Definition` cannot say
  const decode = Schema.decodeUnknownEffect(input as Decoder, reading);
  type Encoder = Schema.ConstraintEncoder<unknown>;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- answers need no services, which `Definition` cannot say
  const encode = Schema.encodeUnknownEffect(given.answer as unknown as Encoder, reading);
  let schema: Readonly<Record<string, unknown>> | undefined;
  return {
    ...given,
    method: given.method ?? (given.scope === "read" ? "GET" : "POST"),
    input,
    // Made when it is needed: a command line starts faster without it.
    get inputSchema() {
      schema ??= inputJsonSchema(input);
      return schema;
    },
    run: Effect.fn(`action.${given.name}`)(function* (raw: unknown) {
      const asked = yield* decode(raw).pipe(
        Effect.mapError((error): WrongInput => ({ _tag: "WrongInput", problems: explain(error) })),
      );
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the decoder of this very input made it
      const said = yield* given.run(asked as InputOf<I>);
      const { data, extras } = said instanceof Reply ? said : new Reply(said, {});
      const sent = yield* encode(data).pipe(
        // Nobody is refused what is theirs because we described it wrongly. The contract test fails instead.
        Effect.catch((error) => Effect.as(notAsDescribed(given.name, explain(error)), data)),
      );
      return new Reply<unknown>(sent, extras);
    }),
  };
}
