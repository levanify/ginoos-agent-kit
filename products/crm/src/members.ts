import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Rows } from "./database.ts";
import type { Member } from "./schema.ts";

/** The one organization of a CRM that runs without Agent Access. */
export const LOCAL = "local";

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const roles = z.enum(["editor", "viewer"]);

type Stored = Pick<Member, "id" | "name" | "role"> & { active: boolean };
const memberOf = ({ active, ...member }: Stored): Member => ({
  ...member,
  ...(active ? {} : { former: true as const }),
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
  async list(): Promise<Member[]> {
    const rows = await this.#rows.all<Stored>(
      "SELECT id,name,role,active FROM members WHERE organization=$1 ORDER BY added",
    );
    return rows.map(memberOf);
  }
  async get(id: string): Promise<Member | undefined> {
    const row = await this.#rows.get<Stored>(
      "SELECT id,name,role,active FROM members WHERE organization=$1 AND id=$2",
      [id],
    );
    return row && memberOf(row);
  }
  async setRole(id: string, role: string) {
    changed(
      await this.#rows.run(
        "UPDATE members SET role=$3 WHERE organization=$1 AND id=$2",
        [id, roles.parse(role)],
      ),
    );
  }

  /** With Agent Access: the people behind these members. */
  async persons(ids: readonly string[]): Promise<string[]> {
    const rows = await this.#rows.all<{ person: string }>(
      `SELECT person FROM members
       WHERE organization=$1 AND person IS NOT NULL AND id=ANY($2)`,
      [[...ids]],
    );
    return rows.map(({ person }) => person);
  }
  /** The names of the people who are active, of all or of these. */
  async names(persons?: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.#rows.all<{ person: string; name: string }>(
      `SELECT person,name FROM members
       WHERE organization=$1 AND active AND person IS NOT NULL
       AND ($2::text[] IS NULL OR person=ANY($2))`,
      [persons ? [...persons] : null],
    );
    return new Map(rows.map(({ person, name }) => [person, name]));
  }
  /** These people are in the organization now. Somebody who comes back is the member they were. */
  async arrived(people: readonly { id: string; name: string }[]) {
    await this.#rows.run(
      `INSERT INTO members(organization,id,person,name,role,active)
       SELECT $1,id,person,name,'editor',true
       FROM unnest($2::text[],$3::text[],$4::text[]) WITH ORDINALITY AS here(id,person,name,place)
       ORDER BY place
       ON CONFLICT(organization,person) DO UPDATE SET name=excluded.name, active=true`,
      [
        people.map(() => randomUUID()),
        people.map(({ id }) => id),
        people.map(({ name }) => name),
      ],
    );
  }
  async left(persons: readonly string[]) {
    await this.#rows.run(
      "UPDATE members SET active=false WHERE organization=$1 AND person=ANY($2)",
      [[...persons]],
    );
  }
  async ofPerson(person: string): Promise<string | undefined> {
    const row = await this.#rows.get<{ id: string }>(
      "SELECT id FROM members WHERE organization=$1 AND person=$2 AND active",
      [person],
    );
    return row?.id;
  }

  /** Without Agent Access: whoever has the token is the member. Only its hash is stored. */
  async add(
    name: string,
    role = "editor",
    token = randomBytes(32).toString("hex"),
  ) {
    const id = randomUUID();
    await this.#rows.run(
      `INSERT INTO members(organization,id,name,role,token,active)
       VALUES($1,$2,$3,$4,$5,true)`,
      [
        id,
        z.string().trim().min(1).max(100).parse(name),
        roles.parse(role),
        hash(z.string().min(20).parse(token)),
      ],
    );
    return { id, token };
  }
  async ofToken(token: string): Promise<string | undefined> {
    const row = await this.#rows.get<{ id: string }>(
      "SELECT id FROM members WHERE organization=$1 AND token=$2 AND active",
      [hash(token)],
    );
    return row?.id;
  }
  async rotate(id: string) {
    const token = randomBytes(32).toString("hex");
    changed(
      await this.#rows.run(
        "UPDATE members SET token=$3, active=true WHERE organization=$1 AND id=$2",
        [id, hash(token)],
      ),
    );
    return token;
  }
  async revoke(id: string) {
    changed(
      await this.#rows.run(
        "UPDATE members SET token=NULL, active=false WHERE organization=$1 AND id=$2",
        [id],
      ),
    );
  }
}
function changed(rows: number) {
  if (!rows) throw Error("Unknown member");
}
