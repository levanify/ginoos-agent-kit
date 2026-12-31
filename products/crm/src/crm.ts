/** What one member can do in one organization. HTTP, MCP and the demo all go through here. */
import { createHash } from "node:crypto";
import {
  type DatabaseError,
  once,
  type Receipts,
} from "@agent-kit/database/effect";
import { newId } from "@agent-kit/product/effect";
import { int, isoDate, record } from "@agent-kit/product/effect/schema";
import { Context, DateTime, Effect, Layer, Result, Schema } from "effect";
import { Imported, RowOf } from "./answers.ts";
import { Directory } from "./directory.ts";
import {
  Forbidden,
  Invalid,
  KeyReused,
  KeyWithdrawn,
  type NotFound,
  Stale,
} from "./errors.ts";
import { importPeople, linesOf } from "./import.ts";
import { membersIn } from "./members.ts";
import {
  type Change,
  type Context as Brief,
  Filters,
  type Kind,
  kinds,
  type Links,
  type Member,
  type Preview,
  type Row,
  type Settings,
  templates,
  type Workspace,
} from "./model.ts";
import { read } from "./reading.ts";
import { everything, Records } from "./records.ts";
import { present } from "./rights.ts";
import { linksOf, openAt } from "./rules.ts";
import { search } from "./search.ts";
import { Caller, type Session, type Shut } from "./session.ts";
import { type Rows, Stored } from "./stored.ts";

/** What was asked, in the words of the HTTP API. Receipts hold a hash of it, so its form never changes. */
type Asked = readonly [method: "POST" | "PATCH", path: string, data: unknown];
const digest = (request: Asked) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex");

/** The version that was read, and the fields to change. The kind of record says which fields there are. */
const Edit = Schema.Struct({
  version: int.check(Schema.isGreaterThan(0)),
  changes: record(Schema.String, Schema.Unknown),
});
const Key = Schema.String.check(Schema.isMaxCodePoints(160));

const StoredRecord = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(kinds),
  body: Schema.fromJsonString(RowOf()),
});
const Version = Schema.Struct({
  id: Schema.String,
  version: Schema.Int,
  actor: Schema.String,
  via: Schema.String,
  at: Schema.String,
  body: Schema.fromJsonString(RowOf()),
});
/** Without a result the receipt was withdrawn: the answer may have had something that is private now. */
const Receipt = Schema.Struct({
  digest: Schema.String,
  result: Schema.NullOr(Schema.String),
});

export const FollowUps = Schema.Struct({
  ownerId: Schema.optional(Schema.String),
  dueThrough: Schema.optional(isoDate),
  personId: Schema.optional(Schema.String),
});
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

const load = Effect.fnUntraced(function* (rows: Rows, session: Session) {
  // One statement, so that no record is there without those that decide who sees it. Latest change first.
  const found = yield* rows
    .rows(StoredRecord)
    .all(
      "SELECT id,kind,body FROM records WHERE organization=$1 ORDER BY changed DESC",
    );
  // After the records, so everybody whom they name is there.
  const members = yield* membersIn(rows).list;
  const me = yield* Effect.fromResult(
    present(
      members.find(({ id }) => id === session.member),
      session,
    ),
  );
  const now = DateTime.formatIso(yield* DateTime.now);
  return new Records({ rows: found, members, me, now });
});
/** Writes everything that changed at once, so a large import does not hold the organization for long. */
const store = Effect.fnUntraced(function* (
  rows: Rows,
  { changed, me }: Records,
  via: string,
) {
  if (!changed.length) return;
  const ids = changed.map(({ record }) => record.id);
  const bodies = changed.map(({ record }) => JSON.stringify(record));
  yield* rows.run(
    `INSERT INTO records(organization,id,kind,body)
     SELECT $1,id,kind,body
     FROM unnest($2::text[],$3::text[],$4::text[]) WITH ORDINALITY AS saved(id,kind,body,place)
     ORDER BY place
     ON CONFLICT(organization,id) DO UPDATE SET body=excluded.body, changed=excluded.changed`,
    [ids, changed.map(({ kind }) => kind), bodies],
  );
  yield* rows.run(
    `INSERT INTO history(organization,id,version,actor,via,at,body)
     SELECT $1,id,version::integer,$2,$3,at,body
     FROM unnest($4::text[],$5::text[],$6::text[],$7::text[]) AS saved(id,version,at,body)`,
    [
      me.id,
      via,
      ids,
      changed.map(({ record }) => String(record.version)),
      changed.map(({ record }) => record.updatedAt),
      bodies,
    ],
  );
});
/** The first answers of one member. Each key has one, for as long as the CRM is there. */
const receiptsOf = <A>(
  rows: Rows,
  member: string,
  answer: Schema.ConstraintDecoder<A>,
): Receipts<A, KeyWithdrawn | DatabaseError> => {
  const stored = Schema.decodeUnknownEffect(Schema.fromJsonString(answer));
  return {
    find: Effect.fnUntraced(function* (key) {
      const receipt = yield* rows
        .rows(Receipt)
        .one(
          "SELECT digest,result FROM receipts WHERE organization=$1 AND actor=$2 AND key=$3",
          [member, key],
        );
      if (!receipt) return undefined;
      if (receipt.result === null)
        return yield* new KeyWithdrawn({
          message: "Receipt withdrawn after a privacy change.",
        });
      // We wrote it, so one that cannot be read is a mistake of ours.
      const first = yield* Effect.catchTag(
        stored(receipt.result),
        "SchemaError",
        (error) => Effect.die(error),
      );
      return { print: receipt.digest, answer: first };
    }),
    keep: (key, { print, answer }) =>
      Effect.asVoid(
        rows.run(
          "INSERT INTO receipts(organization,actor,key,digest,result) VALUES($1,$2,$3,$4,$5)",
          [member, key, print, JSON.stringify(answer)],
        ),
      ),
  };
};

/** The fields that a list can be narrowed by. Records of some kinds have only a part of them. */
interface Filterable extends Links {
  readonly ownerId?: string | undefined;
  readonly status?: string | undefined;
  readonly due?: string | undefined;
}
const matches = (record: Filterable, wanted: typeof Filters.Type) =>
  (!wanted.related || linksOf(record).includes(wanted.related)) &&
  (!wanted.ownerId || record.ownerId === wanted.ownerId) &&
  (!wanted.status || record.status === wanted.status) &&
  (!wanted.dueThrough ||
    (record.due !== undefined && record.due <= wanted.dueThrough));

type Reads<A, E = never> = Effect.Effect<A, E | Shut, Caller>;
type Writes<A, E = never> = Reads<
  A,
  E | Invalid | NotFound | KeyReused | KeyWithdrawn
>;

export class Crm extends Context.Service<
  Crm,
  {
    /** Who has this session now. */
    readonly memberOf: (session: Session) => Effect.Effect<Member, Forbidden>;
    readonly settings: Reads<Settings>;
    readonly workspace: Reads<Workspace>;
    /** What a member has to do now, their own when nobody is named. */
    readonly followUps: (
      wanted: typeof FollowUps.Type,
    ) => Reads<Row<"tasks">[]>;
    readonly list: <K extends Kind>(
      kind: K,
      filter: unknown,
    ) => Reads<{ total: number; items: Row<K>[] }, Invalid>;
    readonly get: <K extends Kind>(
      kind: K,
      id: string,
    ) => Reads<Row<K>, NotFound>;
    readonly context: <K extends Kind>(
      kind: K,
      id: string,
    ) => Reads<Brief<K>, NotFound>;
    readonly history: (kind: Kind, id: string) => Reads<Change[], NotFound>;
    readonly create: <K extends Kind>(
      kind: K,
      data: unknown,
      key?: string,
    ) => Writes<Row<K>>;
    /** `data` is the version that was read and the fields to change. */
    readonly update: <K extends Kind>(
      kind: K,
      id: string,
      data: unknown,
      key?: string,
    ) => Writes<Row<K>, Stale>;
    readonly importPeople: (data: unknown, key?: string) => Writes<Preview>;
  }
>()("crm/Crm") {
  static readonly layer = Layer.effect(
    Crm,
    Effect.gen(function* () {
      const stored = yield* Stored;
      const directory = yield* Directory;
      const asking = Effect.flatMap(Caller, ({ session }) => session);

      const reading = <A, E>(
        work: (records: Records) => Result.Result<A, E>,
      ): Reads<A, E> =>
        Effect.flatMap(asking, (session) =>
          stored.of(session.organization).read((rows) =>
            Effect.gen(function* () {
              return yield* Effect.fromResult(work(yield* load(rows, session)));
            }),
          ),
        );
      /** The same key with the same request gives the first result and changes nothing. */
      const writing = Effect.fn("Crm.write")(function* <A, E>(
        request: Asked,
        key: string | undefined,
        answer: Schema.ConstraintDecoder<A>,
        work: (records: Records) => Effect.Effect<A, E>,
      ) {
        const session = yield* asking;
        const { organization, member, via, agent } = session;
        yield* directory.check(
          organization,
          idsIn(request[2]).filter((id) => id !== member),
        );
        const print = digest(request);
        return yield* stored.of(organization).write((rows) =>
          Effect.gen(function* () {
            const records = yield* load(rows, session);
            const { me } = records;
            if (me.role !== "editor")
              return yield* new Forbidden({ message: "Viewer access only" });
            const change = Effect.gen(function* () {
              const result = yield* work(records);
              yield* store(rows, records, via);
              if (agent)
                yield* rows.run(
                  `INSERT INTO events(organization,actor,connection,action,at,trace)
                   VALUES($1,$2,$3,$4,$5,$6)`,
                  [
                    me.id,
                    agent.id,
                    `${request[0]} ${request[1].split("/")[1]}`,
                    DateTime.formatIso(yield* DateTime.now),
                    agent.trace ?? null,
                  ],
                );
              return result;
            });
            const id = key || undefined;
            if (id !== undefined) yield* Effect.fromResult(read(Key, id));
            const receipts = receiptsOf(rows, me.id, answer);
            return yield* once(
              { id, print, reused: "refuse", receipts },
              change,
            );
          }).pipe(
            Effect.catchTag("ChangeIdReused", () =>
              Effect.fail(
                new KeyReused({
                  message:
                    "Idempotency key already used for a different request",
                }),
              ),
            ),
          ),
        );
      });

      const settings = Effect.gen(function* () {
        const session = yield* asking;
        yield* directory.readAll(session.organization);
        return yield* stored.of(session.organization).read((rows) =>
          Effect.gen(function* () {
            const members = yield* membersIn(rows).list;
            const mine = members.find(({ id }) => id === session.member);
            const me = yield* Effect.fromResult(present(mine, session));
            return { me, members, pipelines: templates };
          }),
        );
      }).pipe(Effect.withSpan("Crm.settings"));

      return Crm.of({
        memberOf: Effect.fn("Crm.memberOf")(function* (session) {
          const found = yield* stored
            .of(session.organization)
            .read((rows) => membersIn(rows).get(session.member));
          return yield* Effect.fromResult(present(found, session));
        }),
        settings,
        workspace: Effect.gen(function* () {
          const known = yield* settings;
          const records = yield* reading((all) =>
            Result.succeed(everything(all)),
          );
          return { ...known, ...records };
        }).pipe(Effect.withSpan("Crm.workspace")),
        followUps: Effect.fn("Crm.followUps")(function* ({
          ownerId,
          dueThrough,
          personId,
        }) {
          const now = DateTime.toDateUtc(yield* DateTime.now);
          return yield* reading((records) =>
            Result.succeed(
              openAt(now, records.list("tasks")).filter(
                (task) =>
                  task.ownerId === (ownerId ?? records.me.id) &&
                  (!dueThrough || task.due <= dueThrough) &&
                  (!personId || task.personIds?.includes(personId)),
              ),
            ),
          );
        }),
        list: Effect.fn("Crm.list")(function* (kind, filter) {
          const wanted = yield* Effect.fromResult(read(Filters, filter));
          return yield* reading((records) => {
            const items = search(
              records.list(kind).filter((record) => matches(record, wanted)),
              wanted.q,
              (record) => record,
              (id) => Result.getOrUndefined(records.get("companies", id))?.name,
            );
            return Result.succeed({
              total: items.length,
              items: items.slice(wanted.offset, wanted.offset + wanted.limit),
            });
          });
        }),
        get: Effect.fn("Crm.get")((kind, id) =>
          reading((records) => records.get(kind, id)),
        ),
        context: Effect.fn("Crm.context")((kind, id) =>
          reading((records) => briefOf(records, kind, id)),
        ),
        history: Effect.fn("Crm.history")(function* (kind, id) {
          const session = yield* asking;
          return yield* stored.of(session.organization).read((rows) =>
            Effect.gen(function* () {
              // Before the look at who may see it. A version that is written in between, and is private, is not in here.
              const versions = yield* rows.rows(Version).all(
                `SELECT id,version,actor,via,at,body FROM history
                 WHERE organization=$1 AND id=$2 ORDER BY version DESC`,
                [id],
              );
              const records = yield* load(rows, session);
              yield* Effect.fromResult(records.get(kind, id));
              return versions.map(({ body, ...version }) => ({
                ...version,
                kind,
                record: body,
              }));
            }),
          );
        }),
        create: (kind, data, key) =>
          writing(["POST", `/${kind}`, data], key, RowOf(kind), (records) =>
            Effect.gen(function* () {
              records.supply(yield* Effect.replicateEffect(newId, 2));
              return yield* Effect.fromResult(records.save(kind, data));
            }),
          ),
        update: (kind, id, data, key) =>
          writing(
            ["PATCH", `/${kind}/${id}`, data],
            key,
            RowOf(kind),
            (records) => Effect.fromResult(edited(records, kind, id, data)),
          ),
        importPeople: (data, key) =>
          writing(["POST", "/import", data], key, Imported, (records) =>
            Effect.gen(function* () {
              const all = yield* Effect.fromResult(linesOf(data));
              // Each line can bring a person and their company.
              const most = all.lines.length * 2;
              records.supply(yield* Effect.replicateEffect(newId, most));
              return yield* Effect.fromResult(importPeople(records, all));
            }),
          ),
      });
    }),
  );
}

const briefOf = <K extends Kind>(
  records: Records,
  kind: K,
  id: string,
): Result.Result<Brief<K>, NotFound> =>
  Result.gen(function* () {
    const record = yield* records.get(kind, id);
    const { companyId }: Links & { id: string } = record;
    return {
      record,
      company: companyId ? yield* records.get("companies", companyId) : null,
      deals: records.list("deals").filter((deal) => linksOf(deal).includes(id)),
      tasks: records
        .list("tasks")
        .filter((task) => linksOf(task).includes(id) && task.status !== "Done")
        .sort((a, b) => a.due.localeCompare(b.due)),
      interactions: records
        .list("interactions")
        .filter((interaction) => linksOf(interaction).includes(id))
        .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
        .slice(0, 10),
    };
  });
const edited = <K extends Kind>(
  records: Records,
  kind: K,
  recordId: string,
  data: unknown,
): Result.Result<Row<K>, Invalid | NotFound | Stale> =>
  Result.gen(function* () {
    const old = yield* records.get(kind, recordId);
    const { version, changes } = yield* read(Edit, data);
    if (old.version !== version)
      return yield* Result.fail(
        new Stale({
          message: "Stale edit. Reload this record before saving.",
        }),
      );
    if ("followUp" in changes)
      return yield* Result.fail(
        new Invalid({ message: "Create a linked task instead" }),
      );
    const {
      id: _id,
      createdAt: _createdAt,
      createdBy: _createdBy,
      updatedAt: _updatedAt,
      version: _version,
      followUpId: _followUpId,
      ...fields
    } = old;
    return yield* records.save(kind, { ...fields, ...changes }, old);
  });
