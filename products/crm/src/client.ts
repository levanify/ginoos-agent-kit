import { CrmError, REFUSALS, type RefusalCode } from "./errors.ts";
import type {
  Change,
  Changes,
  Context,
  Filter,
  Input,
  Kind,
  Me,
  Preview,
  Row,
  Workspace,
} from "./schema.ts";

export { CrmError, REFUSALS, type RefusalCode } from "./errors.ts";
export * from "./schema.ts";
export { type Searchable, search } from "./search.ts";

const isCode = (code: unknown): code is RefusalCode =>
  typeof code === "string" && Object.hasOwn(REFUSALS, code);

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
  async request<T>(
    method: string,
    path: string,
    data?: unknown,
    key?: string,
  ): Promise<T> {
    const response = await fetch(`${this.url}/v1/${path}`, {
      method,
      headers: {
        ...(this.#token && { Authorization: `Bearer ${this.#token}` }),
        ...(this.organization && { "X-Organization": this.organization }),
        ...(data !== undefined && {
          "Content-Type": "application/json",
          "Idempotency-Key": key ?? crypto.randomUUID(),
          ...(this.member && { "X-Member": this.member }),
        }),
      },
      ...(data !== undefined && { body: JSON.stringify(data) }),
    });
    const value = await response.json();
    if (response.ok) return value;
    // A newer server may give a code that this client does not know.
    throw new CrmError(
      isCode(value.code) ? value.code : "internal",
      value.error,
      response.status,
    );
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
