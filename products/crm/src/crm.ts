import { createHash } from "node:crypto";
import { z } from "zod";
import type { Database, Rows } from "./database.ts";
import { refuse } from "./errors.ts";
import { importPeople } from "./import.ts";
import { Members } from "./members.ts";
import { everything, Records } from "./records.ts";
import {
  type Change,
  type Context,
  type Kind,
  filters,
  type Links,
  linksOf,
  type Member,
  type Preview,
  type Row,
  templates,
  type Workspace,
} from "./schema.ts";
import type { Session } from "./session.ts";

/** What was asked, in the words of the HTTP API. Receipts hold a hash of it, so its form never changes. */
type Asked = readonly [method: "POST" | "PATCH", path: string, data: unknown];
const digest = (request: Asked) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex");
const edit = z.strictObject({
  version: z.int().positive(),
  changes: z.record(z.string(), z.unknown()),
});

/** What one member can do in one organization. HTTP, MCP and the demo all go through here. */
export class Crm {
  readonly #db: Database;
  readonly #rows: Rows;
  readonly #session: Session;
  constructor(db: Database, session: Session) {
    this.#db = db;
    this.#rows = db.of(session.organization);
    this.#session = session;
  }

  me(): Member {
    return this.#who().me;
  }
  workspace(): Workspace {
    return this.#read((records, members) => ({
      me: records.me,
      members,
      pipelines: templates,
      ...everything(records),
    }));
  }
  list<K extends Kind>(
    kind: K,
    filter: unknown,
  ): { total: number; items: Row<K>[] } {
    const wanted = filters.parse(filter);
    return this.#read((records) => {
      const items = records
        .list(kind)
        .filter((record) => matches(record, wanted));
      return {
        total: items.length,
        items: items.slice(wanted.offset, wanted.offset + wanted.limit),
      };
    });
  }
  get<K extends Kind>(kind: K, id: string): Row<K> {
    return this.#read((records) => records.get(kind, id));
  }
  context<K extends Kind>(kind: K, id: string): Context<K> {
    return this.#read((records) => {
      const record = records.get(kind, id);
      const { companyId }: Links & { id: string } = record;
      return {
        record,
        company: companyId ? records.get("companies", companyId) : null,
        deals: records
          .list("deals")
          .filter((deal) => linksOf(deal).includes(id)),
        tasks: records
          .list("tasks")
          .filter(
            (task) => linksOf(task).includes(id) && task.status !== "Done",
          )
          .sort((a, b) => a.due.localeCompare(b.due)),
        interactions: records
          .list("interactions")
          .filter((interaction) => linksOf(interaction).includes(id))
          .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
          .slice(0, 10),
      };
    });
  }
  history(kind: Kind, id: string): Change[] {
    return this.#read((records) => {
      records.get(kind, id);
      return this.#rows
        .all(
          `SELECT id,version,actor,via,at,body FROM history
           WHERE organization=:organization AND id=:id ORDER BY version DESC`,
          { id },
        )
        .map((row) => ({
          id: String(row.id),
          version: Number(row.version),
          actor: String(row.actor),
          via: String(row.via),
          at: String(row.at),
          kind,
          record: JSON.parse(String(row.body)),
        }));
    });
  }

  create<K extends Kind>(kind: K, data: unknown, key?: string): Row<K> {
    return this.#write(["POST", `/${kind}`, data], key, (records) =>
      records.save(kind, data),
    );
  }
  /** `data` is the version that was read and the fields to change. */
  update<K extends Kind>(
    kind: K,
    id: string,
    data: unknown,
    key?: string,
  ): Row<K> {
    return this.#write(["PATCH", `/${kind}/${id}`, data], key, (records) => {
      const old = records.get(kind, id);
      const { version, changes } = edit.parse(data);
      if (old.version !== version)
        refuse("stale", "Stale edit. Reload this record before saving.");
      if ("followUp" in changes)
        refuse("invalid", "Create a linked task instead");
      const {
        id: _,
        createdAt,
        createdBy,
        updatedAt,
        version: __,
        followUpId,
        ...fields
      } = old;
      return records.save(kind, { ...fields, ...changes }, old);
    });
  }
  importPeople(data: unknown, key?: string): Preview {
    return this.#write(["POST", "/import", data], key, (records) =>
      importPeople(records, data),
    );
  }

  /** Asked in every transaction, so that somebody who was removed a moment ago is out. */
  #who(): { me: Member; members: Member[] } {
    const members = new Members(this.#rows).list();
    const me = members.find((member) => member.id === this.#session.member);
    if (!me || me.former)
      refuse(
        "forbidden",
        "You are not a member of this organization any more.",
      );
    return {
      me: this.#session.write ? me : { ...me, role: "viewer" },
      members,
    };
  }
  #records(): [Records, Member[]] {
    const { me, members } = this.#who();
    return [new Records(this.#rows, me, members, this.#session.via), members];
  }
  #read<T>(work: (records: Records, members: Member[]) => T): T {
    return this.#db.transaction("read", () => work(...this.#records()));
  }
  /** The same key with the same request gives the first result and changes nothing. */
  #write<T>(
    request: Asked,
    key: string | undefined,
    work: (records: Records) => T,
  ): T {
    return this.#db.transaction("write", () => {
      const [records] = this.#records();
      const { me } = records;
      if (me.role !== "editor") refuse("forbidden", "Viewer access only");
      if (key) {
        z.string().max(160).parse(key);
        const receipt = this.#rows.get(
          "SELECT digest,result FROM receipts WHERE organization=:organization AND actor=:actor AND key=:key",
          { actor: me.id, key },
        );
        if (receipt) {
          if (receipt.result === null)
            refuse(
              "key_withdrawn",
              "Receipt withdrawn after a privacy change.",
            );
          if (receipt.digest !== digest(request))
            refuse(
              "key_reused",
              "Idempotency key already used for a different request",
            );
          return JSON.parse(String(receipt.result));
        }
      }
      const result = work(records);
      const { agent } = this.#session;
      if (agent)
        this.#rows.run(
          `INSERT INTO events(organization,actor,connection,action,at,trace)
           VALUES(:organization,:actor,:connection,:action,:at,:trace)`,
          {
            actor: me.id,
            connection: agent.id,
            action: `${request[0]} ${request[1].split("/")[1]}`,
            at: new Date().toISOString(),
            trace: agent.trace ?? null,
          },
        );
      if (key)
        this.#rows.run(
          "INSERT INTO receipts VALUES(:organization,:actor,:key,:digest,:result)",
          {
            actor: me.id,
            key,
            digest: digest(request),
            result: JSON.stringify(result),
          },
        );
      return result;
    });
  }
}

/** The fields that a list can be narrowed by. Records of some kinds have only a part of them. */
interface Searchable extends Links {
  name: string;
  email?: string | null | undefined;
  phone?: string | undefined;
  notes?: string | undefined;
  domain?: string | undefined;
  title?: string | undefined;
  source?: string | undefined;
  tags?: string[] | undefined;
  ownerId?: string | undefined;
  status?: string | undefined;
  due?: string | undefined;
}
function matches(record: Searchable, wanted: z.output<typeof filters>) {
  const words = [
    record.name,
    record.email,
    record.phone,
    record.notes,
    record.domain,
    record.title,
    record.source,
    ...(record.tags ?? []),
  ];
  return (
    (!wanted.related || linksOf(record).includes(wanted.related)) &&
    (!wanted.ownerId || record.ownerId === wanted.ownerId) &&
    (!wanted.status || record.status === wanted.status) &&
    (!wanted.dueThrough ||
      (record.due !== undefined && record.due <= wanted.dueThrough)) &&
    words.join(" ").toLowerCase().includes(wanted.q.toLowerCase())
  );
}
