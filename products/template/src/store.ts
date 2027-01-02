/** Reading and changing notes. */
import {
  type Check,
  Principal,
  ROLES,
  Role,
  roleFrom,
  type Share,
} from "@agent-access/client/effect";
import {
  Database,
  type DatabaseError,
  once,
  printOf,
  type Receipts,
} from "@miso-agent-stack/database/effect";
import { Invalid, NotAllowed, newId } from "@miso-agent-stack/product/effect";
import { Context, DateTime, Effect, Layer, Result, Schema } from "effect";
import { Actor } from "./actor.ts";
import { type NoteRows, rowsIn } from "./database.ts";
import {
  ChangedSince,
  type Content,
  Note,
  NoteId,
  NoteNotFound,
  Revision,
  Summary,
  Version,
} from "./model.ts";
import { append, fold } from "./rules.ts";

const ShareRow = Schema.Struct({ principal: Principal, role: Role });
const Receipt = Schema.Struct({ input: Schema.String, id: NoteId, revision: Revision });
/** A note that the actor may open in this role. Only `access` makes one. */
type Opened = { readonly id: NoteId; readonly role: typeof Role.Type; readonly rows: NoteRows };
type Refused = NoteNotFound | NotAllowed | DatabaseError;
const anyChange: Check = () => Result.void;

const make = Effect.gen(function* () {
  const db = yield* Database;
  const rowsOf = rowsIn(db);

  const sharesOf = ({ rows }: Pick<Opened, "rows">) =>
    rows.all(ShareRow, "SELECT principal, role FROM shares WHERE organization=$1 AND note=$2");
  const access = Effect.fnUntraced(function* (id: NoteId, least: typeof Role.Type) {
    const { organization, identity } = yield* Actor;
    const rows = rowsOf.about(organization, id);
    const shares = yield* sharesOf({ rows });
    const role = roleFrom(shares, identity, { sharePublicly: false });
    if (!role)
      return yield* new NoteNotFound({
        message: "There is no such note, or it is not shared with you.",
      });
    if (ROLES.indexOf(role) < ROLES.indexOf(least))
      return yield* new NotAllowed({
        message: `This needs the role ${least}.`,
        next: "An owner can give it.",
      });
    return { id, role, rows } satisfies Opened;
  });
  type Work<Input extends unknown[], T, E> = (
    opened: Opened,
    ...input: Input
  ) => Effect.Effect<T, E, Actor>;
  type About<Input extends unknown[], T, E> = (
    id: NoteId,
    ...input: Input
  ) => Effect.Effect<T, E | Refused, Actor>;
  /** What needs `least` and changes nothing. */
  const reads =
    <Input extends unknown[], T, E>(
      least: typeof Role.Type,
      work: Work<Input, T, E>,
    ): About<Input, T, E> =>
    (id, ...input) =>
      Effect.flatMap(access(id, least), (opened) => work(opened, ...input));
  /** What needs `least` and writes: all of it is saved, or nothing, and one change of a note at a time. */
  const changes =
    <Input extends unknown[], T, E>(
      least: typeof Role.Type,
      work: Work<Input, T, E>,
    ): About<Input, T, E> =>
    (id, ...input) =>
      db.transaction(reads(least, work)(id, ...input), { lock: `note:${id}` });

  const latest = Effect.fnUntraced(function* ({ rows }: Opened) {
    const now = yield* rows.one(
      Note,
      `SELECT note AS id, revision, title, body, updated FROM notes JOIN versions USING(organization, note, revision)
       WHERE organization=$1 AND note=$2`,
    );
    return now ?? (yield* Effect.die(new Error("The shares name a note that is not there")));
  });
  const past = Effect.fnUntraced(function* ({ rows }: Opened, revision: number) {
    const found = yield* rows.one(
      Note,
      `SELECT note AS id, revision, title, body, updated FROM versions
       WHERE organization=$1 AND note=$2 AND revision=$3`,
      revision,
    );
    return (
      found ??
      (yield* new Invalid({ message: "There is no such revision.", next: "Look at the history." }))
    );
  });
  /** Saves a new revision. Earlier ones stay as they are. */
  const save = Effect.fnUntraced(function* (
    { id, rows }: Pick<Opened, "id" | "rows">,
    revision: number,
    { title, body }: Content,
  ) {
    const { person, agent } = yield* Actor;
    const author = person.name + (agent ? ` via ${agent.name}` : "");
    const now = yield* DateTime.now;
    const updated = DateTime.formatIso(now);
    yield* rows.run(
      `INSERT INTO notes(organization, note, revision) VALUES($1, $2, $3)
       ON CONFLICT (organization, note) DO UPDATE SET revision=$3`,
      revision,
    );
    yield* rows.run(
      `INSERT INTO versions(organization, note, revision, title, folded, body, author, updated)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
      ...[revision, title, fold(title), body, author, updated],
    );
    return { id, revision, title, body, updated } satisfies Note;
  });
  /** The latest, if it is still the revision that this change was made for. */
  const unchanged = Effect.fnUntraced(function* (opened: Opened, revision: number) {
    const now = yield* latest(opened);
    if (now.revision === revision) return now;
    return yield* new ChangedSince({
      message: "The note was changed since.",
      next: "Read it again before you change it.",
    });
  });
  /**
   * Does something once for each changeId of a connection. A repeat gets what the first call made, and the
   * same changeId for something else is refused.
   */
  const onlyOnce = Effect.fnUntraced(function* <E>(
    changeId: string | undefined,
    input: readonly unknown[],
    work: Effect.Effect<Note, E, Actor>,
  ) {
    const { organization, person, agent } = yield* Actor;
    const call = [person.id, agent?.id ?? "", changeId ?? ""];
    const receipts: Receipts<Note, Refused | Invalid, Actor> = {
      find: Effect.fnUntraced(function* () {
        const first = yield* rowsOf.of(organization).one(
          Receipt,
          `SELECT input, note AS id, revision FROM receipts
           WHERE organization=$1 AND person=$2 AND connection=$3 AND change=$4`,
          ...call,
        );
        if (!first) return undefined;
        const opened = yield* access(first.id, "viewer");
        const answer = yield* past(opened, first.revision);
        return { print: first.input, answer };
      }),
      keep: (_, { print, answer }) =>
        Effect.asVoid(
          rowsOf.about(organization, answer.id).run(
            `INSERT INTO receipts(organization, note, revision, person, connection, change, input)
             VALUES($1, $2, $3, $4, $5, $6, $7)`,
            ...[answer.revision, ...call, print],
          ),
        ),
    };
    const id = changeId === undefined ? undefined : [organization, ...call];
    return yield* once({ id, print: printOf(input), reused: "refuse", receipts }, work).pipe(
      Effect.provideService(Database, db),
      Effect.catchTag(
        "ChangeIdReused",
        () =>
          new Invalid({
            message: "This changeId belongs to another change.",
            next: "Take a new one.",
          }),
      ),
    );
  });
  /** Somebody has to own it. Checked after the change, because two people can change this at once. */
  const keepsOwner = Effect.fnUntraced(function* (opened: Opened) {
    if ((yield* sharesOf(opened)).some(({ role }) => role === "owner")) return;
    return yield* new Invalid({
      message: "Somebody has to own it.",
      next: "Make another person owner first.",
    });
  });

  return {
    /** What this actor may open, changed last first, 30 at once. `next` is the `after` for the ones that follow. */
    list: Effect.fn("Store.list")(function* (text: string, after: string = "") {
      const { organization, principals } = yield* Actor;
      const found = yield* rowsOf.of(organization).all(
        Summary,
        `SELECT DISTINCT note AS id, revision, title, updated
         FROM shares JOIN notes USING(organization, note) JOIN versions USING(organization, note, revision)
         WHERE organization=$1 AND principal = ANY($2::text[])
           AND strpos(folded, $3) > 0 AND ($4 = '' OR updated || note < $4 COLLATE "C")
         ORDER BY updated DESC, id DESC LIMIT 31`,
        ...[[...principals], fold(text), after],
      );
      const notes = found.slice(0, 30);
      const last = found.length > notes.length && notes.at(-1);
      return { notes, next: last ? last.updated + last.id : null };
    }),
    create: Effect.fn("Store.create")(function* (content: Content, changeId?: string) {
      const { organization, person, principals } = yield* Actor;
      const principal = Principal.make(`member:${organization}:${person.id}`);
      if (!principals.includes(principal))
        return yield* new NotAllowed({
          message: "Only members of the organization can add to it.",
        });
      const work = Effect.gen(function* () {
        const made = yield* newId;
        const id = NoteId.make(made);
        const rows = rowsOf.about(organization, id);
        const note = yield* save({ id, rows }, 1, content);
        yield* rows.run(
          "INSERT INTO shares(organization, note, principal, role) VALUES($1, $2, $3, 'owner')",
          principal,
        );
        return note;
      });
      return yield* db.transaction(onlyOnce(changeId, ["create", content], work));
    }),
    read: reads("viewer", latest),
    role: reads("viewer", ({ role }) => Effect.succeed(role)),
    history: reads("viewer", ({ rows }) =>
      rows.all(
        Version,
        `SELECT revision, title, author, updated FROM versions
         WHERE organization=$1 AND note=$2 ORDER BY revision DESC LIMIT 100`,
      ),
    ),
    edit: changes(
      "editor",
      Effect.fn("Store.edit")(function* (
        opened: Opened,
        revision: number,
        edits: Partial<Content>,
      ) {
        return yield* save(opened, revision + 1, {
          ...(yield* unchanged(opened, revision)),
          ...edits,
        });
      }),
    ),
    add: changes("editor", (opened, text: string, changeId?: string) => {
      const work = Effect.gen(function* () {
        const now = yield* latest(opened);
        const next = yield* Effect.fromResult(append(now, text));
        return yield* save(opened, now.revision + 1, next);
      });
      return onlyOnce(changeId, ["add", opened.id, text], work);
    }),
    restore: changes(
      "editor",
      Effect.fn("Store.restore")(function* (opened: Opened, revision: number, from: number) {
        yield* unchanged(opened, revision);
        const earlier = yield* past(opened, from);
        return yield* save(opened, revision + 1, earlier);
      }),
    ),
    shares: reads("viewer", sharesOf),
    /** `check` has the last word on the shares as they are now, in the same transaction. */
    share: changes(
      "owner",
      Effect.fn("Store.share")(function* (
        opened: Opened,
        { principal, role }: Share,
        check: Check = anyChange,
      ) {
        const shares = yield* sharesOf(opened);
        yield* Effect.fromResult(check(shares));
        yield* opened.rows.run(
          `INSERT INTO shares(organization, note, principal, role) VALUES($1, $2, $3, $4)
           ON CONFLICT (organization, note, principal) DO UPDATE SET role=$4`,
          ...[principal, role],
        );
        yield* keepsOwner(opened);
      }),
    ),
    unshare: changes(
      "owner",
      Effect.fn("Store.unshare")(function* (
        opened: Opened,
        principal: typeof Principal.Type,
        check: Check = anyChange,
      ) {
        const shares = yield* sharesOf(opened);
        yield* Effect.fromResult(check(shares));
        yield* opened.rows.run(
          "DELETE FROM shares WHERE organization=$1 AND note=$2 AND principal=$3",
          principal,
        );
        yield* keepsOwner(opened);
      }),
    ),
    /** Fails if nothing can be read. */
    check: Effect.asVoid(db.one("SELECT 1 FROM notes LIMIT 1")),
  };
});

/**
 * The only owner of what is saved. Everything about a note goes through `reads` or `changes`, which name
 * the least role for it and look the actor's role up before anything else happens.
 */
export class Store extends Context.Service<Store, Effect.Success<typeof make>>()(
  "agent-notes/store",
) {}
export const storeLayer = Layer.effect(Store, make);
