/** The server, for a command: how to reach it, and as whom. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Connecting } from "@agent-access/client";
import { Context, type Duration, Effect, Option, Result, Schema } from "effect";
import type { Settings } from "../config.js";
import { readAs, sayIssues } from "../errors.js";
import { SourceMetadata, type Brain, type Role } from "../types.js";
import type { Typed } from "./words.js";

/** Why a command ended without doing what it should, said to whoever typed it. */
export class CommandFailed extends Schema.TaggedError<
  CommandFailed,
  { readonly brand: unique symbol }
>()("CommandFailed", { message: Schema.String }) {}
export const failed = (message: string) => new CommandFailed({ message });
export const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Work with files or answers, which says itself what went wrong. */
export const attempt = <A>(work: () => Promise<A>, say = why) =>
  Effect.tryPromise({ try: work, catch: (error) => failed(say(error)) });
/** What Node says of a file that is there already. */
export const Existing = Schema.Struct({ code: Schema.Literal("EEXIST") });

export const ownerKeyIn = (home: string) => join(home, "owner-key");
export const hostOf = (set: Settings, { values }: Typed) => values.host ?? set.host;
const localOf = (host: string, port: number) =>
  `http://${host === "0.0.0.0" ? "127.0.0.1" : host === "::1" ? "[::1]" : host}:${port}`;
export const originOf = (set: Settings, words: Typed) =>
  set.origin ?? localOf(hostOf(set, words), set.port);

export type Listed = Brain & { role: Role };
export const line = (b: Listed) => `${b.id}  ${b.name}, ${b.role}`;
interface Session {
  readonly url: string;
  readonly headers: Record<string, string>;
}
const refusing = Schema.decodeUnknownOption(
  Schema.Struct({ error: Schema.Struct({ message: Schema.String }) }),
);
const Metadata = Schema.fromJsonString(Schema.Unknown);
const readJson = Schema.decodeUnknownResult(Metadata);
/** What came back, all of it. */
export interface Answered {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array<ArrayBuffer>;
}
const textOf = ({ body }: Answered) => new TextDecoder().decode(body);
const LONGEST = "2 minutes";
/** For a large file on a slow line, and for work that a model does. */
export const LONG = "1 hour";
/** What Node says of a server that has the question and is silent for five minutes. */
const Silent = Schema.Struct({
  cause: Schema.Struct({
    code: Schema.Literals(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]),
  }),
});

const make = Effect.fnUntraced(function* (set: Settings, words: Typed) {
  const flags = words.values;
  const reach = (
    url: string,
    path: string,
    init: RequestInit,
    longest: Duration.Input = LONGEST,
  ): Effect.Effect<Answered, CommandFailed> => {
    const late = () =>
      failed(
        `The server at ${url} did not answer in time.${init.method === "GET" ? "" : " It may still do what you asked, so look before you ask again."}`,
      );
    return Effect.tryPromise({
      try: (signal) =>
        fetch(`${url}${path}`, { ...init, signal }).then((res) =>
          res.arrayBuffer().then((body) => ({
            ok: res.ok,
            status: res.status,
            headers: res.headers,
            body: new Uint8Array(body),
          })),
        ),
      catch: (error) =>
        Schema.is(Silent)(error)
          ? late()
          : failed(`No server answers at ${url}. Start it with \`agent-brain serve\`.`),
    }).pipe(Effect.timeoutOrElse({ duration: longest, orElse: () => Effect.fail(late()) }));
  };
  /** With a key, as an agent. Without one, as the owner of this computer's brains, who signs in with the owner key as in a browser. */
  const signIn = yield* Effect.cached(
    Effect.gen(function* (): Effect.fn.Return<Session, CommandFailed> {
      const url = set.url ?? localOf(hostOf(set, words), set.port),
        origin = originOf(set, words);
      if (set.key) return { url, headers: { authorization: `Bearer ${set.key}` } };
      // The owner key opens everything here, so it is never sent to a server elsewhere.
      const kept = attempt(() => readFile(ownerKeyIn(set.home), "utf8")).pipe(
        Effect.catchTag("CommandFailed", () => Effect.succeed("")),
      );
      const key = set.url ? "" : (set.people.OWNER_KEY ?? (yield* kept).trim());
      if (!key)
        return yield* failed(
          "No key. Run `agent-brain serve` on this computer first, or set both AGENT_BRAIN_URL and AGENT_BRAIN_KEY to use a server elsewhere.",
        );
      const res = yield* reach(url, "/access/signin", {
        method: "POST",
        redirect: "manual",
        headers: { origin },
        body: new URLSearchParams({ key }),
      });
      const cookie = res.headers.get("set-cookie")?.split(";")[0];
      if (!cookie)
        return yield* failed(
          `The server at ${url} does not take the owner key of this computer. If it is not yours alone, set AGENT_BRAIN_KEY to an agent's key.`,
        );
      return { url, headers: { origin, cookie } };
    }),
  );
  const metadata =
    flags.metadata === undefined
      ? Effect.undefined
      : Effect.gen(function* () {
          const given = yield* Schema.decodeUnknownEffect(Metadata)(flags.metadata).pipe(
            Effect.mapError(() => failed('--metadata has to be JSON, like {"site":"Port"}.')),
          );
          return yield* Effect.fromResult(readAs(SourceMetadata)(given)).pipe(
            Effect.mapError(({ message, issues }) =>
              failed(issues ? sayIssues(issues, "--metadata") : message),
            ),
          );
        });
  const send = Effect.fnUntraced(function* (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: string | Uint8Array<ArrayBuffer>,
    longest?: Duration.Input,
  ) {
    const session = yield* signIn;
    return yield* reach(
      session.url,
      `/v1${path}`,
      { method, headers: { ...session.headers, ...headers }, ...(body !== undefined && { body }) },
      longest,
    );
  });
  const answer = Effect.fnUntraced(function* <T>(res: Answered) {
    const out = Result.getOrElse(readJson(textOf(res)), () => ({}));
    if (!res.ok)
      return yield* failed(
        Option.match(refusing(out), {
          onSome: ({ error }) => error.message,
          onNone: () =>
            res.status === 401
              ? "This key is not valid. Connect again for a new one."
              : `The server answered ${res.status}.`,
        }),
      );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server is this same program, and its actions have these types
    return out as T;
  });
  const call = <T>(method: string, path: string, body?: object, longest?: Duration.Input) =>
    Effect.flatMap(
      send(
        method,
        path,
        body === undefined ? {} : { "content-type": "application/json" },
        body && JSON.stringify(body),
        longest,
      ),
      (res) => answer<T>(res),
    );
  const brains = Effect.map(call<{ brains: Listed[] }>("GET", "/brains"), (all) => all.brains);
  /** The brain that is meant. */
  const brain = yield* Effect.cached(
    Effect.gen(function* () {
      const all = yield* brains;
      const asked = flags.brain?.toLowerCase();
      const found = asked
        ? all.filter((b) => b.id === asked || b.name.toLowerCase() === asked)
        : all;
      const [only, ...others] = found;
      if (only && !others.length) return only.id;
      if (!all.length)
        return yield* failed(
          'There is no brain yet. Make one with `agent-brain create "Emerging tech"`.',
        );
      return yield* failed(
        `Say which brain with --brain:\n${(found.length ? found : all).map(line).join("\n")}`,
      );
    }),
  );
  return {
    signIn,
    call,
    brains,
    metadata,
    send,
    answer,
    inBrain: Effect.map(brain, (id) => `/brains/${id}`),
    /** Something in that brain. */
    ask: <T>(method: string, path: string, body?: object, longest?: Duration.Input) =>
      Effect.flatMap(brain, (id) => call<T>(method, `/brains/${id}${path}`, body, longest)),
    /** Exactly what an agent would see. */
    tool: Effect.fn("Remote.tool")(function* (name: string, input: object) {
      const { url } = yield* signIn;
      const key = set.key ?? (yield* call<Connecting>("GET", "/connecting")).key;
      const res = yield* reach(url, `/mcp/${yield* brain}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: input },
        }),
      });
      const raw = textOf(res);
      const reply = yield* Schema.decodeEffect(Reply)(
        raw.startsWith("{") ? raw : (/^data: (.+)$/m.exec(raw)?.[1] ?? "{}"),
      ).pipe(Effect.mapError(() => failed(`The server answered ${res.status}.`)));
      if (!reply.result)
        return yield* failed(
          typeof reply.error === "object"
            ? reply.error.message
            : `The server answered ${res.status}.`,
        );
      const text = reply.result.content
        .map((c) => c.text)
        .join("\n")
        .replace(/<\/?agent-brain>\n?/g, "");
      return reply.result.isError ? yield* failed(text) : text;
    }),
  };
});
/** What a server says over MCP, also one of an earlier version, which wraps it in an event. */
const Reply = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.optionalKey(
      Schema.Struct({
        content: Schema.Array(Schema.Struct({ text: Schema.String })),
        isError: Schema.optionalKey(Schema.Boolean),
      }),
    ),
    error: Schema.optionalKey(
      Schema.Union([Schema.String, Schema.Struct({ message: Schema.String })]),
    ),
  }),
);

export class Remote extends Context.Service<Remote, Effect.Success<ReturnType<typeof make>>>()(
  "agent-brain-sdk/cli/remote",
) {
  static readonly for = make;
}
