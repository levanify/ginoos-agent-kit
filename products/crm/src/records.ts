/**
 * The records of one organization during one transaction, as one member may see and change them. Every read and
 * write of a record goes through here, so nobody has to remember who may see what. It asks nobody: the rows, the
 * time and new IDs are given to it, and src/crm.ts writes down what `changed` has.
 */
import { Result } from "effect";
import { Invalid, NotFound } from "./errors.ts";
import {
  Creates,
  type Input,
  type Kind,
  type Links,
  lost,
  type Member,
  type Meta,
  type Row,
  templates,
} from "./model.ts";
import { read } from "./reading.ts";
import { type Guarded, isVisible, unchanged } from "./rights.ts";

type Tables = { [K in Kind]: Map<string, Row<K>> };
type Refused = Invalid | NotFound;
/** Completes and checks what somebody sent. `previous` is there for an edit. */
type Complete<K extends Kind> = (
  input: unknown,
  meta: Meta,
  previous?: Row<K>,
) => Result.Result<Row<K>, Refused>;

const refuse = (message: string) => Result.fail(new Invalid({ message }));

export interface Given {
  /** Latest change first. */
  readonly rows: readonly {
    readonly id: string;
    readonly kind: Kind;
    readonly body: Row<Kind>;
  }[];
  readonly members: readonly Member[];
  readonly me: Member;
  /** When this happens. */
  readonly now: string;
}
export class Records {
  readonly me: Member;
  /** What `save` changed, in this order. */
  readonly changed: { kind: Kind; record: Row<Kind> }[] = [];
  readonly #members: readonly Member[];
  readonly #now: string;
  #ids: readonly string[] = [];
  readonly #tables: Tables = {
    companies: new Map(),
    people: new Map(),
    deals: new Map(),
    interactions: new Map(),
    tasks: new Map(),
  };

  constructor({ rows, members, me, now }: Given) {
    for (const { kind, body } of rows) this.#put(kind, body);
    this.me = me;
    this.#members = members;
    this.#now = now;
  }
  #put<K extends Kind>(kind: K, record: Row<K>) {
    const table: Map<string, Row<K>> = this.#tables[kind];
    table.set(record.id, record);
  }
  readonly #dealOf = (id: string) => this.#tables.deals.get(id);

  list<K extends Kind>(kind: K): Row<K>[] {
    const table: Map<string, Row<K>> = this.#tables[kind];
    return [...table.values()].filter((record) =>
      isVisible(record, this.me.id, this.#dealOf),
    );
  }
  /** Answers the same for a hidden record, one of another organization and one that never was. */
  get<K extends Kind>(kind: K, id: string): Result.Result<Row<K>, NotFound> {
    const table: Map<string, Row<K>> = this.#tables[kind];
    const record = table.get(id);
    return record && isVisible(record, this.me.id, this.#dealOf)
      ? Result.succeed(record)
      : Result.fail(new NotFound({ message: "Record not found" }));
  }

  /** New IDs for what comes: two for each thing that somebody creates, because an interaction can bring a task. */
  supply(ids: readonly string[]) {
    this.#ids = ids;
  }
  #newId(): string {
    const [id, ...others] = this.#ids;
    if (id === undefined) throw new Error("More new records than new IDs");
    this.#ids = others;
    return id;
  }
  /** Checks it and has it from now on. */
  save<K extends Kind>(
    kind: K,
    input: unknown,
    previous?: Row<K>,
  ): Result.Result<Row<K>, Refused> {
    const meta: Meta = {
      id: previous?.id ?? this.#newId(),
      createdAt: previous?.createdAt ?? this.#now,
      createdBy: previous?.createdBy ?? this.me.id,
      updatedAt: this.#now,
      version: (previous?.version ?? 0) + 1,
      ...(previous?.followUpId ? { followUpId: previous.followUpId } : {}),
    };
    const complete: Complete<K> = this.#complete[kind];
    return Result.gen(this, function* () {
      const record = yield* complete(input, meta, previous);
      if (previous) yield* unchanged(previous, record);
      this.#put(kind, record);
      this.changed.push({ kind, record });
      return record;
    });
  }

  readonly #complete: { [K in Kind]: Complete<K> } = {
    companies: (input, meta, previous) =>
      Result.gen(this, function* () {
        const fields = yield* read(Creates.companies, input);
        const ownerId = yield* this.#owner(fields, previous);
        return { ...fields, ...meta, ownerId };
      }),
    people: (input, meta, previous) =>
      Result.gen(this, function* () {
        const fields = yield* read(Creates.people, input);
        yield* this.#linked(fields);
        const ownerId = yield* this.#owner(fields, previous);
        return { ...fields, ...meta, ownerId };
      }),
    deals: (input, meta, previous) =>
      Result.gen(this, function* () {
        const fields = yield* read(Creates.deals, input);
        yield* this.#linked(fields);
        if (!previous)
          for (const id of fields.team ?? []) yield* this.#colleague(id);
        if (!templates[fields.pipeline].includes(fields.stage))
          return yield* refuse("Invalid stage for this pipeline");
        if (lost.includes(fields.stage) && !fields.reason)
          return yield* refuse("Provide a pass or loss reason");
        const ownerId = yield* this.#owner(fields, previous);
        const currency = fields.currency ?? "USD";
        return yield* this.#seenBy(
          { ...fields, ...meta, ownerId, currency },
          ownerId,
        );
      }),
    interactions: (input, meta, previous) =>
      Result.gen(this, function* () {
        const { followUp, ...fields } = yield* read(
          Creates.interactions,
          input,
        );
        yield* this.#linked(fields);
        const record: Row<"interactions"> = { ...fields, ...meta };
        // The workplace is frozen when the interaction is logged. Companies that were given win, for backfills.
        if (!previous && !fields.companyIds?.length)
          record.companyIds = yield* this.#workplacesOf(fields);
        if (followUp) {
          this.#put("interactions", record);
          const task: Input<"tasks"> = {
            ...followUp,
            personIds: record.personIds,
            companyIds: record.companyIds,
            interactionId: record.id,
          };
          record.followUpId = (yield* this.save("tasks", task)).id;
        }
        return record;
      }),
    tasks: (input, meta, previous) =>
      Result.gen(this, function* () {
        const fields = yield* read(Creates.tasks, input);
        yield* this.#linked(fields);
        const ownerId = yield* this.#owner(fields, previous);
        const record: Row<"tasks"> = {
          ...fields,
          ...meta,
          ownerId,
          status: fields.status ?? "Open",
          timeZone: fields.timeZone ?? "UTC",
        };
        if (record.interactionId) {
          const source = yield* this.get("interactions", record.interactionId);
          record.personIds ??= source.personIds;
          record.companyIds ??= source.companyIds;
          // A task may be more restricted than its source, and never less. Both are fixed after creation.
          if (!previous) {
            if (source.dealIds) {
              record.dealIds = [
                ...new Set([...source.dealIds, ...(record.dealIds ?? [])]),
              ];
              if (record.dealIds.length > 100)
                return yield* refuse("Too many linked deals");
            }
            if (source.private) record.private = true;
          }
        }
        return yield* this.#seenBy(record, ownerId);
      }),
  };

  #workplacesOf({ personIds = [] }: Links) {
    return Result.map(
      Result.all(personIds.map((id) => this.get("people", id))),
      (people) => [
        ...new Set(
          people
            .map(({ companyId }) => companyId)
            .filter((id) => typeof id === "string"),
        ),
      ],
    );
  }
  /** Nobody can link to what they cannot see. */
  #linked(record: Links): Result.Result<void, NotFound> {
    return Result.gen(this, function* () {
      if (record.companyId) yield* this.get("companies", record.companyId);
      for (const id of record.personIds ?? []) yield* this.get("people", id);
      for (const id of record.companyIds ?? [])
        yield* this.get("companies", id);
      for (const id of record.dealIds ?? []) yield* this.get("deals", id);
      for (const { personId } of record.roles ?? [])
        yield* this.get("people", personId);
    });
  }
  /** Whoever left stays the owner of what they had, until somebody else is chosen. */
  #owner(
    given: { readonly ownerId?: string | undefined },
    previous?: { readonly ownerId?: string | undefined },
  ): Result.Result<string, Invalid> {
    const id = given.ownerId ?? this.me.id;
    return id === previous?.ownerId ? Result.succeed(id) : this.#colleague(id);
  }
  #colleague(id: string): Result.Result<string, Invalid> {
    const member = this.#members.find((one) => one.id === id);
    return !member || member.former
      ? refuse("Unknown member")
      : Result.succeed(id);
  }
  #seenBy<T extends Guarded>(
    record: T,
    owner: string,
  ): Result.Result<T, Invalid> {
    return isVisible(record, owner, this.#dealOf)
      ? Result.succeed(record)
      : refuse("Owner cannot access this record");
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
