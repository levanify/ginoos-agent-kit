/** For programs with promises: the same boards, with the names that they have had since 0.1.0. */
import { Database } from "@agent-kit/database/effect";
import {
  bridge,
  explain,
  isRefusal,
  reading,
  sayRefusal,
} from "@agent-kit/product/effect";
import { Context, Effect, Layer, type Redacted, Result, Schema } from "effect";
import {
  Boards,
  membership,
  type Workspace as WorkspaceOfEffects,
} from "./boards.js";
import * as model from "./model.js";
import type { Refused } from "./refusals.js";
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

interface Problem {
  readonly path: readonly PropertyKey[];
  readonly message: string;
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
    const message = problems
      .map((each) => `${each.path.join(".")} ${each.message}`.trim())
      .join(", ");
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

const today = () => new Date().toISOString().slice(0, 10);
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
const openEdge = (url: string, options: OpenOptions) =>
  bridge(boardsIn(url, options), { rejects });

/** For `application`, which works with the boards that a host has open. The package does not export it. */
export let boardsOf: (db: Kanban) => Layer.Layer<Boards>;
/** Sessions are constructed by the trusted host, never from request bodies. */
export class Kanban {
  #edge: ReturnType<typeof openEdge>;
  #isClosed = false;
  static {
    boardsOf = (db) =>
      Layer.effect(
        Boards,
        Effect.map(
          Effect.promise(() => db.#edge.runtime.context()),
          Context.get(Boards),
        ),
      );
  }
  private constructor(edge: ReturnType<typeof openEdge>) {
    this.#edge = edge;
  }
  /**
   * `postgres://...`, a folder, or `memory:`, which is gone when the process ends. The SQLite file of a version
   * before 0.4.0 moves by itself. Open a folder once: a second process needs a server.
   */
  static async open(url = "memory:", options: OpenOptions = {}) {
    const edge = openEdge(url, options);
    await edge.run(Effect.void);
    return new Kanban(edge);
  }
  close() {
    this.#isClosed = true;
    return this.#edge.close();
  }
  async #run<A>(work: Effect.Effect<A, unknown, Boards>) {
    if (this.#isClosed) throw new Error("These boards are closed");
    return this.#edge.run(work);
  }
  /** Fails when the database does not answer. */
  ping() {
    return this.#run(Effect.flatMap(Boards, ({ ping }) => ping));
  }
  for(session: model.Session) {
    const s = structuredClone(session);
    now(membership(s));
    const run = <A>(
      work: (workspace: WorkspaceOfEffects) => Effect.Effect<A, Refused>,
    ): Promise<A> =>
      this.#run(
        Effect.flatMap(Boards, (boards) => Effect.flatMap(boards.in(s), work)),
      );
    return {
      get: async (project: string) => {
        const wanted = key.parse(project);
        return run((w) => w.get(wanted));
      },
      commit: async (input: model.Change) => {
        requireThat(s.write, "Read-only session", "forbidden");
        const wanted = change.parse(input);
        return run((w) => w.commit(wanted));
      },
      /**
       * The IDs of everybody whom a change can assign or notify. A host with a large directory needs
       * only these people, and the actor, as `members` of the session that commits it, and names in
       * `asked` for whom it looked.
       */
      concerns: async (input: model.Change) => {
        const wanted = change.parse(input);
        return run((w) => w.concerns(wanted));
      },
      unread: () => run((w) => w.unread),
      inbox: (before?: number) => run((w) => w.inbox(before)),
      markRead: (through: number) => run((w) => w.markRead(through)),
      list: () => run((w) => w.list),
      search: async (filter: model.Filter = {}, project?: string) => {
        const wanted = filters.parse(filter);
        const within = project ? key.parse(project) : undefined;
        return run((w) => w.search(wanted, within));
      },
      history: async (project: string, after?: number, limit?: number) => {
        const wanted = key.parse(project);
        return run((w) => w.history(wanted, after, limit));
      },
    };
  }
}
export type Workspace = ReturnType<Kanban["for"]>;
