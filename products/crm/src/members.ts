/**
 * Who is or was in one organization. A member keeps one id there for good, because records, history and
 * receipts name it. So nobody is deleted: whoever left is not active.
 */
import { createHash, randomBytes } from "node:crypto";
import { newId } from "@agent-kit/product/effect";
import { trimmed } from "@agent-kit/product/effect/schema";
import { Effect, Redacted, Schema } from "effect";
import { NotFound } from "./errors.ts";
import type { Member } from "./model.ts";
import { read } from "./reading.ts";
import { MemberId } from "./session.ts";
import type { Rows } from "./stored.ts";

const Role = Schema.Literals(["editor", "viewer"]);
const Name = trimmed.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(100),
);
const Token = Schema.String.check(Schema.isMinCodePoints(20));
const Stored = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Role,
  active: Schema.Boolean,
});
const memberOf = ({ active, ...member }: typeof Stored.Type): Member => ({
  ...member,
  ...(active ? {} : { former: true }),
});
const ById = Schema.Struct({ id: MemberId });
const Person = Schema.Struct({ person: Schema.String });
const Named = Schema.Struct({ person: Schema.String, name: Schema.String });

const hash = (token: Redacted.Redacted) =>
  createHash("sha256").update(Redacted.value(token)).digest("hex");
const newToken = Effect.sync(() =>
  Redacted.make(randomBytes(32).toString("hex")),
);

/** The members, in the transaction that `rows` are from. */
export const membersIn = (rows: Rows) => {
  /** Changes one member. */
  const change = Effect.fn("Members.change")(function* (
    ...statement: Parameters<Rows["run"]>
  ) {
    if (!(yield* rows.run(...statement)))
      return yield* new NotFound({ message: "Unknown member" });
  });
  return {
    list: Effect.map(
      rows
        .rows(Stored)
        .all(
          "SELECT id,name,role,active FROM members WHERE organization=$1 ORDER BY added",
        ),
      (all) => all.map(memberOf),
    ),
    get: (id: string) =>
      Effect.map(
        rows
          .rows(Stored)
          .one(
            "SELECT id,name,role,active FROM members WHERE organization=$1 AND id=$2",
            [id],
          ),
        (found) => found && memberOf(found),
      ),
    setRole: Effect.fn("Members.setRole")(function* (id: string, role: string) {
      const given = yield* Effect.fromResult(read(Role, role));
      yield* change(
        "UPDATE members SET role=$3 WHERE organization=$1 AND id=$2",
        [id, given],
      );
    }),

    /** With Agent Access: the people behind these members. */
    persons: (ids: readonly string[]) =>
      Effect.map(
        rows.rows(Person).all(
          `SELECT person FROM members
           WHERE organization=$1 AND person IS NOT NULL AND id=ANY($2)`,
          [[...ids]],
        ),
        (found) => found.map(({ person }) => person),
      ),
    /** The names of the people who are active, of all or of these. */
    names: (persons?: readonly string[]) =>
      Effect.map(
        rows.rows(Named).all(
          `SELECT person,name FROM members
           WHERE organization=$1 AND active AND person IS NOT NULL
           AND ($2::text[] IS NULL OR person=ANY($2))`,
          [persons ? [...persons] : null],
        ),
        (found): ReadonlyMap<string, string> =>
          new Map(found.map(({ person, name }) => [person, name])),
      ),
    /** These people are in the organization now. Somebody who comes back is the member they were. */
    arrived: Effect.fn("Members.arrived")(function* (
      people: readonly { readonly id: string; readonly name: string }[],
    ) {
      const ids = yield* Effect.replicateEffect(newId, people.length);
      yield* rows.run(
        `INSERT INTO members(organization,id,person,name,role,active)
         SELECT $1,id,person,name,'editor',true
         FROM unnest($2::text[],$3::text[],$4::text[]) WITH ORDINALITY AS here(id,person,name,place)
         ORDER BY place
         ON CONFLICT(organization,person) DO UPDATE SET name=excluded.name, active=true`,
        [ids, people.map(({ id }) => id), people.map(({ name }) => name)],
      );
    }),
    left: (persons: readonly string[]) =>
      rows.run(
        "UPDATE members SET active=false WHERE organization=$1 AND person=ANY($2)",
        [[...persons]],
      ),
    ofPerson: (person: string) =>
      Effect.map(
        rows
          .rows(ById)
          .one(
            "SELECT id FROM members WHERE organization=$1 AND person=$2 AND active",
            [person],
          ),
        (found) => found?.id,
      ),

    /** Without Agent Access: whoever has the token is the member. Only its hash is stored. */
    add: Effect.fn("Members.add")(function* (
      name: string,
      role = "editor",
      token?: Redacted.Redacted,
    ) {
      const id = MemberId.make(yield* newId);
      const given = token ?? (yield* newToken);
      const called = yield* Effect.fromResult(read(Name, name));
      const as = yield* Effect.fromResult(read(Role, role));
      yield* Effect.fromResult(read(Token, Redacted.value(given)));
      yield* rows.run(
        `INSERT INTO members(organization,id,name,role,token,active)
         VALUES($1,$2,$3,$4,$5,true)`,
        [id, called, as, hash(given)],
      );
      return { id, token: given };
    }),
    ofToken: (token: Redacted.Redacted) =>
      Effect.map(
        rows
          .rows(ById)
          .one(
            "SELECT id FROM members WHERE organization=$1 AND token=$2 AND active",
            [hash(token)],
          ),
        (found) => found?.id,
      ),
    rotate: Effect.fn("Members.rotate")(function* (id: string) {
      const token = yield* newToken;
      yield* change(
        "UPDATE members SET token=$3, active=true WHERE organization=$1 AND id=$2",
        [id, hash(token)],
      );
      return token;
    }),
    revoke: (id: string) =>
      change(
        "UPDATE members SET token=NULL, active=false WHERE organization=$1 AND id=$2",
        [id],
      ),
  };
};
export type Members = ReturnType<typeof membersIn>;
