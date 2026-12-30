import type {
  Kind,
  Input,
  Row,
  Workspace,
  Change,
  Preview,
  Filter,
} from "./schema.js";
export * from "./schema.js";
export class CrmError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export class CrmClient {
  constructor(
    readonly url: string,
    private token: string,
  ) {}
  async request<T>(
    method: string,
    path: string,
    data?: unknown,
    key?: string,
  ): Promise<T> {
    const res = await fetch(this.url + "/v1/" + path, {
      method,
      headers: {
        Authorization: "Bearer " + this.token,
        ...(data !== undefined
          ? {
              "Content-Type": "application/json",
              "Idempotency-Key": key ?? crypto.randomUUID(),
            }
          : {}),
      },
      body: JSON.stringify(data),
    });
    const value = await res.json();
    if (!res.ok) throw new CrmError(res.status, value.error);
    return value as T;
  }
  workspace() {
    return this.request<Workspace>("GET", "workspace");
  }
  list<K extends Kind>(kind: K, filter: Filter = {}) {
    return this.request<{ items: Row<K>[]; total: number }>(
      "GET",
      kind +
        "?" +
        new URLSearchParams(
          Object.entries(filter).map(([k, v]) => [k, String(v)]),
        ),
    );
  }
  get<K extends Kind>(kind: K, id: string) {
    return this.request<Row<K>>("GET", kind + "/" + encodeURIComponent(id));
  }
  create<K extends Kind>(kind: K, data: Input<K>, key?: string) {
    return this.request<Row<K>>("POST", kind, data, key);
  }
  update<K extends Kind>(
    kind: K,
    id: string,
    version: number,
    changes: Partial<Omit<Input<K>, "followUp">>,
    key?: string,
  ) {
    return this.request<Row<K>>(
      "PATCH",
      kind + "/" + encodeURIComponent(id),
      { version, changes },
      key,
    );
  }
  context<K extends Kind>(kind: K, id: string) {
    return this.request<{
      record: Row<K>;
      company: Row<"companies"> | null;
      deals: Row<"deals">[];
      tasks: Row<"tasks">[];
      interactions: Row<"interactions">[];
    }>("GET", kind + "/" + encodeURIComponent(id) + "/context");
  }
  history(kind: Kind, id: string) {
    return this.request<Change[]>(
      "GET",
      kind + "/" + encodeURIComponent(id) + "/history",
    );
  }
  importPeople(csv: string, commit = false, key?: string) {
    return this.request<Preview>("POST", "import", { csv, commit }, key);
  }
}
