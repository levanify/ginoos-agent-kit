import { createHash, randomUUID } from "node:crypto";
import {
  type AgentIdentity,
  type Identity,
  type Principal,
  ROLES,
  type Role,
  roleFrom,
  type Share,
} from "@agent-access/client";
import { z } from "zod";
import { type NoteRows, openDatabase } from "./database.ts";
import { append, type Content, fold, type Note, note, Refusal, revision, summary, version } from "./model.ts";

/** Who asks, and in which organization: a person in the browser, or an agent for a person. */
export type Actor = Identity & {
  organization: string;
  scopes: AgentIdentity["scopes"];
  agent?: AgentIdentity["agent"];
};
/** A note that this actor may open in this role. Only `access` makes one. */
type Opened = { id: string; role: Role; rows: NoteRows };

const share = z.object({ principal: z.custom<Principal>((p) => typeof p === "string"), role: z.enum(ROLES) });
const receipt = z.object({ digest: z.string(), id: z.string(), revision });

/**
 * The only owner of what is saved. Everything about a note goes through `reads` or `changes`, which name
 * the least role for it and look the actor's role up before anything else happens.
 */
export function openStore(path: string) {
  const db = openDatabase(path);

  function access(actor: Actor, id: string, least: Role): Opened {
    const rows = db.about(actor.organization, id);
    const role = roleFrom(sharesOf({ rows }), actor, { sharePublicly: false });
    if (!role) throw new Refusal("not_found", "There is no such note, or it is not shared with you.");
    if (ROLES.indexOf(role) < ROLES.indexOf(least))
      throw new Refusal("not_allowed", `This needs the role ${least}. An owner can give it.`);
    return { id, role, rows };
  }
  type Work<Input extends unknown[], T> = (opened: Opened, actor: Actor, ...input: Input) => T;
  /** What needs `least` and changes nothing. */
  function reads<Input extends unknown[], T>(least: Role, work: Work<Input, T>) {
    return (actor: Actor, id: string, ...input: Input) => work(access(actor, id, least), actor, ...input);
  }
  /** What needs `least` and writes. All of it is saved, or nothing. */
  function changes<Input extends unknown[], T>(least: Role, work: Work<Input, T>) {
    return (actor: Actor, id: string, ...input: Input) =>
      db.transaction(() => work(access(actor, id, least), actor, ...input));
  }

  const sharesOf = ({ rows }: Pick<Opened, "rows">): Share[] =>
    rows
      .all("SELECT principal, role FROM shares WHERE organization=:organization AND note=:note")
      .map((row) => share.parse(row));
  function latest({ rows }: Opened): Note {
    const row = rows.get(
      `SELECT note AS id, revision, title, body, updated FROM notes JOIN versions USING(organization, note, revision)
       WHERE organization=:organization AND note=:note`,
    );
    return note.parse(row);
  }
  function past({ rows }: Opened, revision: number): Note {
    const row = rows.get(
      `SELECT note AS id, revision, title, body, updated FROM versions
       WHERE organization=:organization AND note=:note AND revision=:revision`,
      { revision },
    );
    if (!row) throw new Refusal("invalid", "There is no such revision. Look at the history.");
    return note.parse(row);
  }
  /** Saves a new revision. Earlier ones stay as they are. */
  function save({ id, rows }: Pick<Opened, "id" | "rows">, by: Actor, revision: number, now: Content): Note {
    const { title, body } = now;
    const author = by.person.name + (by.agent ? ` via ${by.agent.name}` : "");
    const updated = new Date().toISOString();
    rows.run(
      `INSERT INTO notes(organization, note, revision) VALUES(:organization, :note, :revision)
       ON CONFLICT DO UPDATE SET revision=:revision`,
      { revision },
    );
    rows.run(
      `INSERT INTO versions(organization, note, revision, title, body, author, updated)
       VALUES(:organization, :note, :revision, :title, :body, :author, :updated)`,
      { revision, title, body, author, updated },
    );
    return { id, revision, title, body, updated };
  }
  /** The latest, if it is still the revision that this change was made for. */
  function unchanged(opened: Opened, revision: number): Note {
    const now = latest(opened);
    if (now.revision === revision) return now;
    throw new Refusal("changed_since", "The note was changed since. Read it again before you change it.");
  }
  /**
   * Does something once for each key of a connection. A repeat gets what the first call made, and the same
   * key for something else is refused.
   */
  function once(actor: Actor, key: string | undefined, input: unknown[], work: () => Note): Note {
    if (key === undefined) return work();
    const call = { person: actor.person.id, connection: actor.agent?.id ?? "", change: key };
    const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const row = db.of(actor.organization).get(
      `SELECT digest, note AS id, revision FROM receipts
       WHERE organization=:organization AND person=:person AND connection=:connection AND change=:change`,
      call,
    );
    if (row) {
      const first = receipt.parse(row);
      if (first.digest === digest) return past(access(actor, first.id, "viewer"), first.revision);
      throw new Refusal("invalid", "This changeId belongs to another change. Take a new one.");
    }
    const made = work();
    db.about(actor.organization, made.id).run(
      `INSERT INTO receipts(organization, note, revision, person, connection, change, digest)
       VALUES(:organization, :note, :revision, :person, :connection, :change, :digest)`,
      { ...call, digest, revision: made.revision },
    );
    return made;
  }
  /** Somebody has to own it. Checked here again, because two people can change this at once. */
  function keepsOwner(opened: Opened) {
    if (!sharesOf(opened).some(({ role }) => role === "owner"))
      throw new Refusal("invalid", "Somebody has to own it. Make another person owner first.");
  }

  return {
    /** What this actor may open, changed last first, 30 at once. `next` is the `after` for the ones that follow. */
    list(actor: Actor, text: string, after = "") {
      const found = db
        .of(actor.organization)
        .all(
          `SELECT DISTINCT note AS id, revision, title, updated
           FROM shares JOIN notes USING(organization, note) JOIN versions USING(organization, note, revision)
           WHERE organization=:organization AND principal IN (SELECT value FROM json_each(:principals))
             AND instr(fold(title), :text) > 0 AND (:after = '' OR updated || note < :after)
           ORDER BY updated DESC, note DESC LIMIT 31`,
          { text: fold(text), after, principals: JSON.stringify(actor.principals) },
        )
        .map((row) => summary.parse(row));
      const notes = found.slice(0, 30);
      const last = found.length > notes.length && notes.at(-1);
      return { notes, next: last ? last.updated + last.id : null };
    },
    create(actor: Actor, content: Content, key?: string) {
      const principal: Principal = `member:${actor.organization}:${actor.person.id}`;
      if (!actor.principals.includes(principal))
        throw new Refusal("not_allowed", "Only members of the organization can add to it.");
      return db.transaction(() =>
        once(actor, key, ["create", content], () => {
          const id = randomUUID();
          const rows = db.about(actor.organization, id);
          const made = save({ id, rows }, actor, 1, content);
          rows.run(
            "INSERT INTO shares(organization, note, principal, role) VALUES(:organization, :note, :principal, 'owner')",
            { principal },
          );
          return made;
        }),
      );
    },
    read: reads("viewer", latest),
    role: reads("viewer", ({ role }) => role),
    history: reads("viewer", ({ rows }) =>
      rows
        .all(
          `SELECT revision, title, author, updated FROM versions
           WHERE organization=:organization AND note=:note ORDER BY revision DESC LIMIT 100`,
        )
        .map((row) => version.parse(row)),
    ),
    edit: changes("editor", (opened, actor, revision: number, edits: Partial<Content>) =>
      save(opened, actor, revision + 1, { ...unchanged(opened, revision), ...edits }),
    ),
    add: changes("editor", (opened, actor, text: string, key?: string) =>
      once(actor, key, ["add", opened.id, text], () => {
        const now = latest(opened);
        return save(opened, actor, now.revision + 1, append(now, text));
      }),
    ),
    restore: changes("editor", (opened, actor, revision: number, from: number) => {
      unchanged(opened, revision);
      return save(opened, actor, revision + 1, past(opened, from));
    }),
    shares: reads("viewer", sharesOf),
    share: changes("owner", (opened, _actor, { principal, role }: Share) => {
      opened.rows.run(
        `INSERT INTO shares(organization, note, principal, role) VALUES(:organization, :note, :principal, :role)
         ON CONFLICT DO UPDATE SET role=:role`,
        { principal, role },
      );
      keepsOwner(opened);
    }),
    unshare: changes("owner", (opened, _actor, principal: Principal) => {
      opened.rows.run(
        "DELETE FROM shares WHERE organization=:organization AND note=:note AND principal=:principal",
        { principal },
      );
      keepsOwner(opened);
    }),
    /** Throws if nothing can be read. */
    check: db.check,
    close: db.close,
  };
}
export type Store = ReturnType<typeof openStore>;
