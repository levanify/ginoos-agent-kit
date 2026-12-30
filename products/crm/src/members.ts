import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Rows } from "./database.ts";
import type { Member } from "./schema.ts";

/** The one organization of a CRM that runs without Agent Access. */
export const LOCAL = "local";

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const roles = z.enum(["editor", "viewer"]);

const memberOf = (row: Record<string, unknown>): Member => ({
  id: String(row.id),
  name: String(row.name),
  role: roles.parse(row.role),
  ...(row.active === 1 ? {} : { former: true as const }),
});

/**
 * Who is or was in one organization. A member keeps one id there for good, because records, history and
 * receipts name it. So nobody is deleted: whoever left is not active.
 */
export class Members {
  readonly #rows: Rows;
  constructor(rows: Rows) {
    this.#rows = rows;
  }
  list(): Member[] {
    return this.#rows
      .all(
        "SELECT id,name,role,active FROM members WHERE organization=:organization ORDER BY rowid",
      )
      .map(memberOf);
  }
  get(id: string): Member | undefined {
    const row = this.#rows.get(
      "SELECT id,name,role,active FROM members WHERE organization=:organization AND id=:id",
      { id },
    );
    return row && memberOf(row);
  }
  setRole(id: string, role: string) {
    this.#change(
      this.#rows.run(
        "UPDATE members SET role=:role WHERE organization=:organization AND id=:id",
        {
          id,
          role: roles.parse(role),
        },
      ),
    );
  }

  /** With Agent Access: the people behind these members, or behind everybody who is active. */
  persons(ids?: readonly string[]): string[] {
    const found = ids
      ? this.#rows.all(
          `SELECT person FROM members WHERE organization=:organization AND person IS NOT NULL
           AND id IN (SELECT value FROM json_each(:ids))`,
          { ids: JSON.stringify(ids) },
        )
      : this.#rows.all(
          "SELECT person FROM members WHERE organization=:organization AND person IS NOT NULL AND active=1",
        );
    return found.map((row) => String(row.person));
  }
  /** These people are in the organization now. Somebody who comes back is the member they were. */
  arrived(people: readonly { id: string; name: string }[]) {
    for (const { id: person, name } of people)
      this.#rows.run(
        `INSERT INTO members(organization,id,person,name,role,active)
         VALUES(:organization,:id,:person,:name,'editor',1)
         ON CONFLICT(organization,person) DO UPDATE SET name=excluded.name, active=1
         WHERE name<>excluded.name OR active=0`,
        { id: randomUUID(), person, name },
      );
  }
  left(persons: readonly string[]) {
    for (const person of persons)
      this.#rows.run(
        "UPDATE members SET active=0 WHERE organization=:organization AND person=:person",
        { person },
      );
  }
  ofPerson(person: string): string | undefined {
    return this.#id(
      this.#rows.get(
        "SELECT id FROM members WHERE organization=:organization AND person=:person AND active=1",
        { person },
      ),
    );
  }

  /** Without Agent Access: whoever has the token is the member. Only its hash is stored. */
  add(name: string, role = "editor", token = randomBytes(32).toString("hex")) {
    const id = randomUUID();
    this.#rows.run(
      `INSERT INTO members(organization,id,name,role,token,active)
       VALUES(:organization,:id,:name,:role,:token,1)`,
      {
        id,
        name: z.string().trim().min(1).max(100).parse(name),
        role: roles.parse(role),
        token: hash(z.string().min(20).parse(token)),
      },
    );
    return { id, token };
  }
  ofToken(token: string): string | undefined {
    return this.#id(
      this.#rows.get(
        "SELECT id FROM members WHERE organization=:organization AND token=:token AND active=1",
        { token: hash(token) },
      ),
    );
  }
  rotate(id: string) {
    const token = randomBytes(32).toString("hex");
    this.#change(
      this.#rows.run(
        "UPDATE members SET token=:token, active=1 WHERE organization=:organization AND id=:id",
        { id, token: hash(token) },
      ),
    );
    return token;
  }
  revoke(id: string) {
    this.#change(
      this.#rows.run(
        "UPDATE members SET token=NULL, active=0 WHERE organization=:organization AND id=:id",
        { id },
      ),
    );
  }

  #id(row: { id?: unknown } | undefined) {
    return row && String(row.id);
  }
  #change(rows: number) {
    if (!rows) throw Error("Unknown member");
  }
}
