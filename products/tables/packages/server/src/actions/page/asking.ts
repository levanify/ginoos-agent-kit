/**
 * What a page can ask, for people who are signed in and for visitors without an account. A definition says what comes in
 * and gives data or a refusal. It knows nothing of requests and answers: the edge makes a route of each.
 */
import { Context, Data, Effect, type Schema } from "effect";
import type { Fails, TooLarge } from "../../data/refusals.ts";
import type { Broken } from "../action.ts";
import { exactly, known, parsed } from "../reading.ts";
import { Person } from "../who.ts";

/** Whoever has no account, as far as tries are counted. */
export class Visitor extends Context.Service<Visitor, string>()(
  "@agent-tables/server/actions/page/asking/Visitor",
) {}

/** Content that a browser may keep, if it asks each time whether it still is the same. */
export class Kept extends Data.TaggedClass("Kept")<{
  /** Another one for other content. */
  readonly print: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Read only for who does not have it yet. */
  readonly content: Effect.Effect<string | Uint8Array<ArrayBuffer>, Fails>;
}> {}
/** A table to download. */
export class Csv extends Data.TaggedClass("Csv")<{
  readonly name: string;
  readonly text: string;
}> {}

interface Limit {
  readonly most: number;
  readonly refusal?: TooLarge | Broken;
}
interface Content {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly text: string;
}
type Texts = Readonly<Record<string, string | undefined>>;
/** What the edge has of a request. */
export interface Given {
  readonly params: Texts;
  readonly query: Texts;
  readonly header: (name: string) => string | undefined;
  /** The body. Without a limit it is what the door has read. */
  readonly read: (limit: Limit | undefined) => Effect.Effect<Content, TooLarge | Broken>;
}

type Plain<Name extends string> = Name extends `${infer Needed}?` ? Needed : Name;
type Names<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? Plain<Name> | Names<`/${Rest}`>
  : Path extends `${string}:${infer Name}`
    ? Plain<Name>
    : never;
interface At<Path extends string> {
  /** The named parts of the address. One that may be left out is empty then. */
  readonly params: Readonly<Record<Names<Path>, string>>;
  readonly header: Given["header"];
}
interface Asked<Path extends string, Body, Query> extends At<Path> {
  readonly body: Body;
  readonly query: Query;
  /** The body as it came. */
  readonly sent: Content;
}
/** Data for whoever asked, or nothing where it is done. */
type Said<E, R> = Effect.Effect<object, E, R> | Effect.Effect<void, E, R>;
type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Address = `/${string}`;
interface TakesBody<Body> {
  /** What the body has to be. Fields that are not known are left out. */
  readonly body: Schema.ConstraintDecoder<Body>;
}
interface TakesQuery<Query> {
  readonly query: Schema.ConstraintDecoder<Query>;
}
interface Definition<Path extends string, Body, Query, By, First, Limits, R> {
  readonly method: Method;
  readonly path: Path;
  /** What has to hold before anything is read of the body. */
  readonly first?: (at: At<Path>, by: By) => Effect.Effect<unknown, Fails, First>;
  /** How large the body may be, where it is not what is usual for a page. */
  readonly limit?: Effect.Effect<Limit, never, Limits>;
  /** Refuses fields of the body that are not known. */
  readonly isExact?: true;
  readonly run: (asked: Asked<Path, Body, Query>, by: By) => Said<Fails, R>;
}
type Without<Name extends string> = { readonly [one in Name]?: undefined };
/**
 * One form for each of the cases with and without a body and a query. If there were one form with parts that may be
 * missing, nothing would say what type a missing part has until `run` is read. Then TypeScript drops all that it knows of
 * the arguments of `run` and takes `any` for them, without a word.
 */
interface AskingBy<By, Who> {
  <const Path extends Address, First = never, Limits = never, R = never>(
    definition: Definition<Path, undefined, undefined, By, First, Limits, R> &
      Without<"body" | "query">,
  ): Asking<Who | First | Limits | R>;
  <const Path extends Address, Body, First = never, Limits = never, R = never>(
    definition: Definition<Path, Body, undefined, By, First, Limits, R> &
      TakesBody<Body> &
      Without<"query">,
  ): Asking<Who | First | Limits | R>;
  <const Path extends Address, Query, First = never, Limits = never, R = never>(
    definition: Definition<Path, undefined, Query, By, First, Limits, R> &
      TakesQuery<Query> &
      Without<"body">,
  ): Asking<Who | First | Limits | R>;
  <const Path extends Address, Body, Query, First = never, Limits = never, R = never>(
    definition: Definition<Path, Body, Query, By, First, Limits, R> &
      TakesBody<Body> &
      TakesQuery<Query>,
  ): Asking<Who | First | Limits | R>;
}
/** One thing that can be asked, ready for the edge. */
export interface Asking<R> {
  readonly method: Method;
  readonly path: Address;
  readonly answer: (given: Given) => Said<Fails | Broken, R>;
}
type Needs<Asks extends readonly Asking<unknown>[]> =
  Asks[number] extends Asking<infer R> ? R : never;
/** Several of them as one list, which needs whatever any of them needs. */
export const together = <const Asks extends readonly Asking<unknown>[]>(...asks: Asks) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- whatever one of them needs, all of them may ask for
  asks as readonly Asking<unknown>[] as readonly Asking<Needs<Asks>>[];

const paramsIn = <Path extends string>(path: Path, params: Texts) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the names are the ones that the address has in it
  Object.fromEntries(
    [...path.matchAll(/:(\w+)/g)].map(([, name = ""]) => [name, params[name] ?? ""]),
  ) as At<Path>["params"];

/** Instead of a body or query where the definition has none. Then its type is undefined, as `AskingBy` says. */
const nothing = <Given>(): Effect.Effect<Given> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the types cannot follow that while `Given` is open
  Effect.succeed(undefined as Given);
const askingBy =
  <By, Who>(who: Effect.Effect<By, never, Who>): AskingBy<By, Who> =>
  <const Path extends Address, Body, Query, First, Limits, R>(
    definition: Definition<Path, Body, Query, By, First, Limits, R> &
      (TakesBody<Body> | Without<"body">) &
      (TakesQuery<Query> | Without<"query">),
  ): Asking<Who | First | Limits | R> => {
    const { method, path, first, limit, body, isExact, query, run } = definition;
    const bodyIn = (text: string) =>
      body === undefined
        ? nothing<Body>()
        : Effect.flatMap(parsed(text), (given) => (isExact ? exactly : known)(body, given));
    const queryIn = (given: Texts) =>
      query === undefined ? nothing<Query>() : known(query, given);
    return {
      method,
      path,
      answer: Effect.fnUntraced(function* ({ params, query, header, read }) {
        const by = yield* who,
          at = { params: paramsIn(path, params), header };
        if (first !== undefined) yield* first(at, by);
        const sent = yield* read(limit === undefined ? undefined : yield* limit);
        return yield* run(
          { ...at, sent, body: yield* bodyIn(sent.text), query: yield* queryIn(query) },
          by,
        );
      }),
    };
  };
/** For people who are signed in. */
export const forPerson = askingBy(Person);
/** For everybody. What lets somebody in is in the address, or a password. */
export const forVisitor = askingBy(Visitor);
