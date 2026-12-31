import { randomUUID } from "node:crypto";
import type { Rows } from "./database.ts";
import { refuse } from "./errors.ts";
import { Members } from "./members.ts";
import {
  type Kind,
  type Links,
  lost,
  type Member,
  type Meta,
  type Row,
  schemas,
  templates,
} from "./schema.ts";
import type { Session } from "./session.ts";

/** What decides who may see a record. */
interface Guarded {
  createdBy: string;
  private?: boolean | undefined;
  team?: string[] | undefined;
  dealIds?: string[] | undefined;
}
/** These stay as they were created, so that earlier versions never reach more people. */
const FIXED = [
  "team",
  "private",
  "dealIds",
  "interactionId",
  "pipeline",
] as const;
type Fixed = { id: string } & { [field in (typeof FIXED)[number]]?: unknown };

type Tables = { [K in Kind]: Map<string, Row<K>> };
/** Completes and checks what somebody sent. `previous` is there for an edit. */
type Complete<K extends Kind> = (
  input: unknown,
  meta: Meta,
  previous?: Row<K>,
) => Row<K>;

/** Somebody who was removed a moment ago is out, and one who only reads through a connection is a viewer there. */
export function present(member: Member | undefined, session: Session): Member {
  if (!member || member.former)
    refuse("forbidden", "You are not a member of this organization any more.");
  return session.write ? member : { ...member, role: "viewer" };
}

/**
 * The records of one organization during one transaction, as one member may see and change them. Every read and
 * write of a record goes through here, so nobody has to remember who may see what.
 */
export class Records {
  readonly me: Member;
  readonly #members: Member[];
  readonly #via: string;
  readonly #tables: Tables;
  /** What `save` changed and `store` has not written yet. */
  readonly #changed: { kind: Kind; record: Row<Kind> }[] = [];

  private constructor(tables: Tables, members: Member[], session: Session) {
    this.#tables = tables;
    this.#members = members;
    this.me = present(
      members.find(({ id }) => id === session.member),
      session,
    );
    this.#via = session.via;
  }
  static async load(rows: Rows, session: Session): Promise<Records> {
    // One statement, so that no record is there without those that decide who sees it. Latest change first.
    const found = await rows.all<{ id: string; kind: Kind; body: string }>(
      "SELECT id,kind,body FROM records WHERE organization=$1 ORDER BY changed DESC",
    );
    const tables: Tables = {
      companies: new Map(),
      people: new Map(),
      deals: new Map(),
      interactions: new Map(),
      tasks: new Map(),
    };
    // Only `store` writes these, after the schema.
    for (const { id, kind, body } of found)
      tables[kind].set(id, JSON.parse(body));
    // After the records, so everybody whom they name is there.
    return new Records(tables, await new Members(rows).list(), session);
  }

  /** Attaching something restricted to a shared contact does not show it to more people. */
  #visible(record: Guarded, member: string): boolean {
    if (record.private && record.createdBy !== member) return false;
    if (
      record.team &&
      record.createdBy !== member &&
      !record.team.includes(member)
    )
      return false;
    return (record.dealIds ?? []).every((id) => {
      const deal = this.#tables.deals.get(id);
      return deal !== undefined && this.#visible(deal, member);
    });
  }
  list<K extends Kind>(kind: K): Row<K>[] {
    const table: Map<string, Row<K>> = this.#tables[kind];
    return [...table.values()].filter((record) =>
      this.#visible(record, this.me.id),
    );
  }
  /** Answers the same for a hidden record, one of another organization and one that never was. */
  get<K extends Kind>(kind: K, id: string): Row<K> {
    const table: Map<string, Row<K>> = this.#tables[kind];
    const record = table.get(id);
    if (!record || !this.#visible(record, this.me.id))
      refuse("not_found", "Record not found");
    return record;
  }

  /** Checks it and has it from now on. `store` writes it. */
  save<K extends Kind>(kind: K, input: unknown, previous?: Row<K>): Row<K> {
    const now = new Date().toISOString();
    const record = this.#complete[kind](
      input,
      {
        id: previous?.id ?? randomUUID(),
        createdAt: previous?.createdAt ?? now,
        createdBy: previous?.createdBy ?? this.me.id,
        updatedAt: now,
        version: (previous?.version ?? 0) + 1,
        ...(previous?.followUpId ? { followUpId: previous.followUpId } : {}),
      },
      previous,
    );
    if (previous) this.#unchanged(previous, record);
    const table: Map<string, Row<K>> = this.#tables[kind];
    table.set(record.id, record);
    this.#changed.push({ kind, record });
    return record;
  }
  /** Writes everything that was saved at once, so a large import does not hold the organization for long. */
  async store(rows: Rows) {
    const changed = this.#changed.splice(0);
    if (!changed.length) return;
    const ids = changed.map(({ record }) => record.id);
    const bodies = changed.map(({ record }) => JSON.stringify(record));
    await rows.run(
      `INSERT INTO records(organization,id,kind,body)
       SELECT $1,id,kind,body
       FROM unnest($2::text[],$3::text[],$4::text[]) WITH ORDINALITY AS saved(id,kind,body,place)
       ORDER BY place
       ON CONFLICT(organization,id) DO UPDATE SET body=excluded.body, changed=excluded.changed`,
      [ids, changed.map(({ kind }) => kind), bodies],
    );
    await rows.run(
      `INSERT INTO history(organization,id,version,actor,via,at,body)
       SELECT $1,id,version::integer,$2,$3,at,body
       FROM unnest($4::text[],$5::text[],$6::text[],$7::text[]) AS saved(id,version,at,body)`,
      [
        this.me.id,
        this.#via,
        ids,
        changed.map(({ record }) => String(record.version)),
        changed.map(({ record }) => record.updatedAt),
        bodies,
      ],
    );
  }

  readonly #complete: { [K in Kind]: Complete<K> } = {
    companies: (input, meta, previous) => {
      const fields = schemas.companies.parse(input);
      return { ...fields, ...meta, ownerId: this.#owner(fields, previous) };
    },
    people: (input, meta, previous) => {
      const fields = schemas.people.parse(input);
      this.#linked(fields);
      return { ...fields, ...meta, ownerId: this.#owner(fields, previous) };
    },
    deals: (input, meta, previous) => {
      const fields = schemas.deals.parse(input);
      this.#linked(fields);
      if (!previous) for (const id of fields.team ?? []) this.#colleague(id);
      if (!templates[fields.pipeline].includes(fields.stage))
        refuse("invalid", "Invalid stage for this pipeline");
      if (lost.includes(fields.stage) && !fields.reason)
        refuse("invalid", "Provide a pass or loss reason");
      const ownerId = this.#owner(fields, previous);
      return this.#seenBy(
        { ...fields, ...meta, ownerId, currency: fields.currency ?? "USD" },
        ownerId,
      );
    },
    interactions: (input, meta, previous) => {
      const { followUp, ...fields } = schemas.interactions.parse(input);
      this.#linked(fields);
      const record: Row<"interactions"> = { ...fields, ...meta };
      // The workplace is frozen when the interaction is logged. Companies that were given win, for backfills.
      if (!previous && !fields.companyIds?.length)
        record.companyIds = [
          ...new Set(
            (fields.personIds ?? [])
              .map((id) => this.get("people", id).companyId)
              .filter((id) => typeof id === "string"),
          ),
        ];
      if (followUp) {
        this.#tables.interactions.set(record.id, record);
        record.followUpId = this.save("tasks", {
          ...followUp,
          personIds: record.personIds,
          companyIds: record.companyIds,
          interactionId: record.id,
        }).id;
      }
      return record;
    },
    tasks: (input, meta, previous) => {
      const fields = schemas.tasks.parse(input);
      this.#linked(fields);
      const ownerId = this.#owner(fields, previous);
      const record: Row<"tasks"> = {
        ...fields,
        ...meta,
        ownerId,
        status: fields.status ?? "Open",
        timeZone: fields.timeZone ?? "UTC",
      };
      if (record.interactionId) {
        const source = this.get("interactions", record.interactionId);
        record.personIds ??= source.personIds;
        record.companyIds ??= source.companyIds;
        // A task may be more restricted than its source, and never less. Both are fixed after creation.
        if (!previous) {
          if (source.dealIds) {
            record.dealIds = [
              ...new Set([...source.dealIds, ...(record.dealIds ?? [])]),
            ];
            if (record.dealIds.length > 100)
              refuse("invalid", "Too many linked deals");
          }
          if (source.private) record.private = true;
        }
      }
      return this.#seenBy(record, ownerId);
    },
  };

  /** Nobody can link to what they cannot see. */
  #linked(record: Links) {
    if (record.companyId) this.get("companies", record.companyId);
    for (const id of record.personIds ?? []) this.get("people", id);
    for (const id of record.companyIds ?? []) this.get("companies", id);
    for (const id of record.dealIds ?? []) this.get("deals", id);
    for (const { personId } of record.roles ?? []) this.get("people", personId);
  }
  /** Whoever left stays the owner of what they had, until somebody else is chosen. */
  #owner(
    given: { ownerId?: string | undefined },
    previous?: { ownerId?: string | undefined },
  ) {
    const id = given.ownerId ?? this.me.id;
    if (id !== previous?.ownerId) this.#colleague(id);
    return id;
  }
  #colleague(id: string) {
    const member = this.#members.find((one) => one.id === id);
    if (!member || member.former) refuse("invalid", "Unknown member");
  }
  #seenBy<T extends Guarded>(record: T, owner: string): T {
    if (!this.#visible(record, owner))
      refuse("invalid", "Owner cannot access this record");
    return record;
  }
  #unchanged(previous: Fixed, record: Fixed) {
    for (const field of FIXED)
      if (JSON.stringify(previous[field]) !== JSON.stringify(record[field]))
        refuse("invalid", `Cannot change ${field} on an existing record`);
  }
}

/** Everything the member may see. */
export const everything = (records: Records): { [K in Kind]: Row<K>[] } => ({
  companies: records.list("companies"),
  people: records.list("people"),
  deals: records.list("deals"),
  interactions: records.list("interactions"),
  tasks: records.list("tasks"),
});
