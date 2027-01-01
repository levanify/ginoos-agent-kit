/** What this package gives to programs and pages of others: functions with promises, and an error that they can catch. */
import { newId } from "@agent-kit/product/effect";
import {
  explain,
  type Problem,
  reading,
} from "@agent-kit/product/effect/schema";
import { Effect, Result, Schema } from "effect";
import { call } from "./calls.ts";
import { REFUSALS, type RefusalCode } from "./codes.ts";
import {
  type Change,
  type Changes,
  type Context,
  Creates,
  Edits,
  type Filter,
  Filters,
  type Input,
  type Kind,
  type Me,
  type Preview,
  type Row,
  type Workspace,
} from "./model.ts";
import { wrong } from "./reading.ts";

/** An expected failure. The message says what a person or an agent can do about it. */
export class CrmError extends Error {
  readonly code: RefusalCode;
  readonly status: number;
  constructor(
    code: RefusalCode,
    message: string,
    status: number = REFUSALS[code],
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
/** What `parse` throws. It has every problem, and its message the first four. */
class WrongInput extends CrmError {
  readonly issues: readonly Problem[];
  constructor(issues: readonly Problem[]) {
    super("invalid", wrong(issues).message);
    this.issues = issues;
  }
}

type Parsed<T> =
  | { readonly success: true; readonly data: T; readonly error?: never }
  | {
      readonly success: false;
      readonly error: CrmError & { readonly issues: readonly Problem[] };
      readonly data?: never;
    };
/** Checks input the way the server does, before it is sent. */
interface Checks<T> {
  readonly parse: (input: unknown) => T;
  readonly safeParse: (input: unknown) => Parsed<T>;
}
function checks<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
): Checks<S["Type"]> {
  const decode = Schema.decodeUnknownResult(schema, reading);
  const safeParse = (input: unknown): Parsed<S["Type"]> => {
    const read = decode(input);
    return Result.isSuccess(read)
      ? { success: true, data: read.success }
      : { success: false, error: new WrongInput(explain(read.failure)) };
  };
  return {
    safeParse,
    parse: (input) => {
      const { success, data, error } = safeParse(input);
      if (!success) throw error;
      return data;
    },
  };
}
/** What creates a record of each kind. */
export const schemas: { readonly [K in Kind]: Checks<Input<K>> } = {
  companies: checks(Creates.companies),
  people: checks(Creates.people),
  deals: checks(Creates.deals),
  interactions: checks(Creates.interactions),
  tasks: checks(Creates.tasks),
};
/** What edits one. */
export const changes: { readonly [K in Kind]: Checks<Changes<K>> } = {
  companies: checks(Edits.companies),
  people: checks(Edits.people),
  deals: checks(Edits.deals),
  interactions: checks(Edits.interactions),
  tasks: checks(Edits.tasks),
};
/** Which records of a kind to list. */
export const filters: Checks<typeof Filters.Type> = checks(Filters);

export class CrmClient {
  readonly url: string;
  readonly #token: string;
  /** Which of their organizations a person in a browser works in. An agent has exactly one. */
  organization: string | undefined;
  /** For whom this client writes. When somebody else is signed in by then, the server writes nothing. */
  member: string | undefined;
  /** Leave the token out in a browser that is signed in. */
  constructor(url: string, token = "") {
    this.url = url;
    this.#token = token;
  }
  /** `T` is what you say that comes back. */
  request<T>(
    method: string,
    path: string,
    data?: unknown,
    key?: string,
  ): Promise<T> {
    const { url, organization, member } = this;
    const connection = { url, token: this.#token, organization, member };
    const asked = Effect.flatMap(newId, (fresh) =>
      call(connection, { method, path, data, key: key ?? fresh }, Schema.Any),
    );
    return Effect.runPromise(Effect.result(asked)).then((answer) => {
      if (Result.isSuccess(answer)) return answer.success;
      const { failure } = answer;
      const { message, status } = failure;
      if (failure._tag === "Refused")
        throw new CrmError(failure.code, message, status);
      // What the network says is not ours, so it stays as it was thrown.
      if (status === undefined) throw failure.cause;
      // Something that is no CRM can say 200 too, and that is no status of an error.
      throw new CrmError("internal", message, status < 400 ? 500 : status);
    });
  }
  me() {
    return this.request<Me>("GET", "me");
  }
  workspace() {
    return this.request<Workspace>("GET", "workspace");
  }
  list<K extends Kind>(kind: K, filter: Filter = {}) {
    const query = new URLSearchParams(
      Object.entries(filter).map(([k, v]) => [k, String(v)]),
    );
    return this.request<{ items: Row<K>[]; total: number }>(
      "GET",
      `${kind}?${query}`,
    );
  }
  get<K extends Kind>(kind: K, id: string) {
    return this.request<Row<K>>("GET", `${kind}/${encodeURIComponent(id)}`);
  }
  create<K extends Kind>(kind: K, data: Input<K>, key?: string) {
    return this.request<Row<K>>("POST", kind, data, key);
  }
  update<K extends Kind>(
    kind: K,
    id: string,
    version: number,
    changes: Changes<K>,
    key?: string,
  ) {
    return this.request<Row<K>>(
      "PATCH",
      `${kind}/${encodeURIComponent(id)}`,
      { version, changes },
      key,
    );
  }
  context<K extends Kind>(kind: K, id: string) {
    return this.request<Context<K>>(
      "GET",
      `${kind}/${encodeURIComponent(id)}/context`,
    );
  }
  history(kind: Kind, id: string) {
    return this.request<Change[]>(
      "GET",
      `${kind}/${encodeURIComponent(id)}/history`,
    );
  }
  importPeople(csv: string, commit = false, key?: string) {
    return this.request<Preview>("POST", "import", { csv, commit }, key);
  }
}
