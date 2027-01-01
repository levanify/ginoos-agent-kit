/** For programs with promises: the same boards, with the names that they have had since 0.1.0. */
import { Database } from "@agent-kit/database/effect";
import {
  bridge,
  explain,
  isRefusal,
  reading,
  sayRefusal,
} from "@agent-kit/product/effect";
import { DateTime, Effect, Layer, type Redacted, Result, Schema } from "effect";
import {
  Boards,
  membership,
  READ_ONLY,
  type Workspace as WorkspaceOfEffects,
} from "./boards.js";
import * as model from "./model.js";
import {
  Forbidden,
  type Problem,
  type Refused,
  sayProblems,
} from "./refusals.js";
import { MIGRATIONS, OLD } from "./schema.js";
import * as rules from "./select.js";

type Code = "invalid" | "missing" | "conflict" | "forbidden";
export class KanbanError extends Error {
  constructor(
    public code: Code,
    message: string,
  ) {
    super(message);
  }
}
export function requireThat(
  ok: unknown,
  message: string,
  code: KanbanError["code"] = "invalid",
): asserts ok {
  if (!ok) throw new KanbanError(code, message);
}
const isCode = (code: string): code is Code =>
  ["invalid", "missing", "conflict", "forbidden"].includes(code);
/** What our own code says no with, as the class that hosts know. Anything else comes as it was. */
const rejects = (error: unknown) =>
  isRefusal(error) && isCode(error.code)
    ? new KanbanError(error.code, sayRefusal(error))
    : error;
function now<T>(result: Result.Result<T, Refused>): T {
  if (Result.isFailure(result)) throw rejects(result.failure);
  return result.success;
}

/** A schema for hosts that check something before they send it. */
export interface Checker<T> {
  /** Throws a `KanbanError` with the code `invalid`. */
  parse(value: unknown): T;
  safeParse(
    value: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: KanbanError; problems: readonly Problem[] };
}
function checker<T>(schema: Schema.Codec<T, unknown>): Checker<T> {
  const read = Schema.decodeUnknownResult(schema, reading);
  const safeParse: Checker<T>["safeParse"] = (value) => {
    const result = read(value);
    if (Result.isSuccess(result))
      return { success: true, data: result.success };
    const problems = explain(result.failure);
    const message = sayProblems(problems).trim();
    return {
      success: false,
      problems,
      error: new KanbanError("invalid", message),
    };
  };
  return {
    safeParse,
    parse(value) {
      const result = safeParse(value);
      if (!result.success) throw result.error;
      return result.data;
    },
  };
}
export const id = checker(model.id);
export const key = checker(model.key);
export const filters = checker<model.Filter>(model.filters);
export const edit = checker<model.Edit>(model.edit);
export const change = checker<model.Change>(model.change);

const today = () => DateTime.formatIsoDateUtc(DateTime.nowUnsafe());
/** `date` is today unless you say another, such as 2026-01-31. */
export const select = (
  project: model.Project,
  filter: model.Filter = {},
  date = today(),
) => rules.select(project, filters.parse(filter), date);
export const report = (
  project: model.Project,
  filter: model.Filter = {},
  date = today(),
) => rules.report(project, filters.parse(filter), date);

/** Only for boards on a server. */
export type OpenOptions = {
  /** Most connections to a server at once. 5 if left out. */
  pool?: number | undefined;
  /** Fills a new, empty database on a server from the SQLite file of a version before 0.4.0. */
  sqliteFile?: string | undefined;
};
/** Boards in a database: `postgres://...`, a folder, or `memory:`. */
export const boardsIn = (
  url: string | Redacted.Redacted,
  options: OpenOptions = {},
) =>
  Boards.layer.pipe(
    Layer.provide(
      Database.layer({
        url,
        name: "kanban",
        migrations: MIGRATIONS,
        pool: options.pool,
        sqlite: { ...OLD, file: options.sqliteFile },
      }),
    ),
  );
/** Checks what a host gives before anything else is done. */
const check = <T>({ safeParse }: Checker<T>, value: unknown) =>
  Effect.suspend(() => {
    const result = safeParse(value);
    return result.success
      ? Effect.succeed(result.data)
      : Effect.fail(result.error);
  });
const openEdge = (url: string, options: OpenOptions) =>
  bridge(boardsIn(url, options), { rejects });

const closed = Effect.die(new Error("These boards are closed"));
/** What is asked of boards after their end. */
const closedBoards = Boards.of({ ping: closed, in: () => closed });
/**
 * For `application`, whose requests are work of the boards that a host has open: `close` waits for them. One that
 * comes later finds closed boards. The package does not export it.
 */
export let runOn: <A>(
  db: Kanban,
  work: Effect.Effect<A, never, Boards>,
) => Promise<A>;
/** Sessions are constructed by the trusted host, never from request bodies. */
export class Kanban {
  #edge: ReturnType<typeof openEdge>;
  #isClosed = false;
  static {
    runOn = (db, work) =>
      db.#isClosed
        ? Effect.runPromise(Effect.provideService(work, Boards, closedBoards))
        : db.#edge.run(work);
  }
  private constructor(edge: ReturnType<typeof openEdge>) {
    this.#edge = edge;
  }
  /**
   * `postgres://...`, a folder, or `memory:`, which is gone when the process ends. The SQLite file of a version
   * before 0.4.0 moves by itself. Open a folder once: a second process needs a server.
   */
  static open(url = "memory:", options: OpenOptions = {}): Promise<Kanban> {
    const edge = openEdge(url, options);
    return edge.run(Effect.sync(() => new Kanban(edge)));
  }
  close() {
    this.#isClosed = true;
    return this.#edge.close();
  }
  #run<A, E>(work: Effect.Effect<A, E, Boards>): Promise<A> {
    return this.#isClosed
      ? Promise.reject(new Error("These boards are closed"))
      : this.#edge.run(work);
  }
  /** Fails when the database does not answer. */
  ping() {
    return this.#run(Effect.flatMap(Boards, ({ ping }) => ping));
  }
  for(session: model.Session) {
    const s = structuredClone(session);
    now(membership(s));
    const run = <A>(
      work: (
        workspace: WorkspaceOfEffects,
      ) => Effect.Effect<A, Refused | KanbanError>,
    ): Promise<A> =>
      this.#run(
        Effect.flatMap(Boards, (boards) => Effect.flatMap(boards.in(s), work)),
      );
    return {
      get: (project: string) =>
        run((w) => Effect.flatMap(check(key, project), w.get)),
      commit: (input: model.Change) =>
        run((w) =>
          s.write
            ? Effect.flatMap(check(change, input), w.commit)
            : new Forbidden({ message: READ_ONLY }),
        ),
      /**
       * The IDs of everybody whom a change can assign or notify. A host with a large directory needs
       * only these people, and the actor, as `members` of the session that commits it, and names in
       * `asked` for whom it looked.
       */
      concerns: (input: model.Change) =>
        run((w) => Effect.flatMap(check(change, input), w.concerns)),
      unread: () => run((w) => w.unread),
      inbox: (before?: number) => run((w) => w.inbox(before)),
      markRead: (through: number) => run((w) => w.markRead(through)),
      list: () => run((w) => w.list),
      search: (filter: model.Filter = {}, project?: string) =>
        run((w) =>
          Effect.gen(function* () {
            const wanted = yield* check(filters, filter);
            const within = project ? yield* check(key, project) : undefined;
            return yield* w.search(wanted, within);
          }),
        ),
      history: (project: string, after?: number, limit?: number) =>
        run((w) =>
          Effect.flatMap(check(key, project), (wanted) =>
            w.history(wanted, after, limit),
          ),
        ),
    };
  }
}
export type Workspace = ReturnType<Kanban["for"]>;
