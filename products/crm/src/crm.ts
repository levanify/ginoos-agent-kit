import { createHash } from "node:crypto";
import { z } from "zod";
import type { Database, Organization } from "./database.ts";
import type { Directory } from "./directory.ts";
import { refuse } from "./errors.ts";
import { importPeople } from "./import.ts";
import { Members } from "./members.ts";
import { everything, present, Records } from "./records.ts";
import {
  type Change,
  type Context,
  type Kind,
  filters,
  type Links,
  linksOf,
  type Member,
  openTasks,
  type Preview,
  type Row,
  type Settings,
  templates,
  type Workspace,
} from "./schema.ts";
import { search } from "./search.ts";
import type { Session } from "./session.ts";

/** What was asked, in the words of the HTTP API. Receipts hold a hash of it, so its form never changes. */
type Asked = readonly [method: "POST" | "PATCH", path: string, data: unknown];
const digest = (request: Asked) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex");
const edit = z.strictObject({
  version: z.int().positive(),
  changes: z.record(z.string(), z.unknown()),
});

interface FollowUps {
  ownerId?: string | undefined;
  dueThrough?: string | undefined;
  personId?: string | undefined;
}
/** Every text in it that could be the id of a member, wherever it stands. */
function idsIn(data: unknown): string[] {
  const found = new Set<string>();
  const open = [data];
  while (open.length) {
    const value = open.pop();
    if (typeof value === "string" && value.length === 36) found.add(value);
    else if (typeof value === "object" && value !== null)
      for (const each of Object.values(value)) open.push(each);
  }
  return [...found];
}

/** What one member can do in one organization. HTTP, MCP and the demo all go through here. */
export class Crm {
  readonly #rows: Organization;
  readonly #session: Session;
  readonly #directory: Directory;
  constructor(db: Database, session: Session, directory: Directory) {
    this.#rows = db.of(session.organization);
    this.#session = session;
    this.#directory = directory;
  }

  me(): Promise<Member> {
    return this.#rows.read(async (rows) =>
      present(await new Members(rows).get(this.#session.member), this.#session),
    );
  }
  async settings(): Promise<Settings> {
    await this.#directory.readAll();
    return this.#rows.read(async (rows) => {
      const members = await new Members(rows).list();
      const me = members.find(({ id }) => id === this.#session.member);
      return {
        me: present(me, this.#session),
        members,
        pipelines: templates,
      };
    });
  }
  async workspace(): Promise<Workspace> {
    const settings = await this.settings();
    return this.#read((records) => ({ ...settings, ...everything(records) }));
  }
  /** What a member has to do now, their own when nobody is named. */
  followUps({
    ownerId,
    dueThrough,
    personId,
  }: FollowUps): Promise<Row<"tasks">[]> {
    return this.#read((records) =>
      openTasks(records.list("tasks")).filter(
        (task) =>
          task.ownerId === (ownerId ?? records.me.id) &&
          (!dueThrough || task.due <= dueThrough) &&
          (!personId || task.personIds?.includes(personId)),
      ),
    );
  }
  list<K extends Kind>(
    kind: K,
    filter: unknown,
  ): Promise<{ total: number; items: Row<K>[] }> {
    const wanted = filters.parse(filter);
    return this.#read((records) => {
      const items = search(
        records.list(kind).filter((record) => matches(record, wanted)),
        wanted.q,
        (record) => record,
        (id) => records.get("companies", id).name,
      );
      return {
        total: items.length,
        items: items.slice(wanted.offset, wanted.offset + wanted.limit),
      };
    });
  }
  get<K extends Kind>(kind: K, id: string): Promise<Row<K>> {
    return this.#read((records) => records.get(kind, id));
  }
  context<K extends Kind>(kind: K, id: string): Promise<Context<K>> {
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
  history(kind: Kind, id: string): Promise<Change[]> {
    return this.#rows.read(async (rows) => {
      // Before the look at who may see it. A version that is written in between, and is private, is not in here.
      const versions = await rows.all<Version>(
        `SELECT id,version,actor,via,at,body FROM history
         WHERE organization=$1 AND id=$2 ORDER BY version DESC`,
        [id],
      );
      (await Records.load(rows, this.#session)).get(kind, id);
      return versions.map(({ body, ...version }) => ({
        ...version,
        kind,
        record: JSON.parse(body),
      }));
    });
  }

  create<K extends Kind>(
    kind: K,
    data: unknown,
    key?: string,
  ): Promise<Row<K>> {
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
  ): Promise<Row<K>> {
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
  importPeople(data: unknown, key?: string): Promise<Preview> {
    return this.#write(["POST", "/import", data], key, (records) =>
      importPeople(records, data),
    );
  }

  #read<T>(work: (records: Records) => T): Promise<T> {
    return this.#rows.read(async (rows) =>
      work(await Records.load(rows, this.#session)),
    );
  }
  /** The same key with the same request gives the first result and changes nothing. */
  async #write<T>(
    request: Asked,
    key: string | undefined,
    work: (records: Records) => T,
  ): Promise<T> {
    await this.#directory.check(
      idsIn(request[2]).filter((id) => id !== this.#session.member),
    );
    return this.#rows.write(async (rows) => {
      const records = await Records.load(rows, this.#session);
      const { me } = records;
      if (me.role !== "editor") refuse("forbidden", "Viewer access only");
      if (key) {
        z.string().max(160).parse(key);
        const receipt = await rows.get<{
          digest: string;
          result: string | null;
        }>(
          "SELECT digest,result FROM receipts WHERE organization=$1 AND actor=$2 AND key=$3",
          [me.id, key],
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
          return JSON.parse(receipt.result);
        }
      }
      const result = work(records);
      await records.store(rows);
      const { agent } = this.#session;
      if (agent)
        await rows.run(
          `INSERT INTO events(organization,actor,connection,action,at,trace)
           VALUES($1,$2,$3,$4,$5,$6)`,
          [
            me.id,
            agent.id,
            `${request[0]} ${request[1].split("/")[1]}`,
            new Date().toISOString(),
            agent.trace ?? null,
          ],
        );
      if (key)
        await rows.run(
          "INSERT INTO receipts(organization,actor,key,digest,result) VALUES($1,$2,$3,$4,$5)",
          [me.id, key, digest(request), JSON.stringify(result)],
        );
      return result;
    });
  }
}
/** One row of the history. */
type Version = Omit<Change, "kind" | "record"> & { body: string };

/** The fields that a list can be narrowed by. Records of some kinds have only a part of them. */
interface Filterable extends Links {
  ownerId?: string | undefined;
  status?: string | undefined;
  due?: string | undefined;
}
const matches = (record: Filterable, wanted: z.output<typeof filters>) =>
  (!wanted.related || linksOf(record).includes(wanted.related)) &&
  (!wanted.ownerId || record.ownerId === wanted.ownerId) &&
  (!wanted.status || record.status === wanted.status) &&
  (!wanted.dueThrough ||
    (record.due !== undefined && record.due <= wanted.dueThrough));
