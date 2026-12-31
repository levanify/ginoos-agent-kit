import type { People, Person, Principal } from "@agent-access/client";
import type { Database } from "./database.ts";
import { CrmError, refuse } from "./errors.ts";
import { Members } from "./members.ts";

/** Brings the members of one organization up to date with who is in it now. */
export interface Directory {
  /** Before a change that names members: whether each of them is still there. */
  check(members: readonly string[]): Promise<void>;
  /** Before a list of everybody. Many calls to Agent Access in a large organization. */
  readAll(): Promise<void>;
}
/** Without Agent Access nobody else decides who a member is. */
export const localDirectory: Directory = {
  check: async () => {},
  readAll: async () => {},
};

/** Agent Access takes at most this many principals in one question. */
const MOST_ASKED = 200;
/**
 * For this long nobody reads everybody again, so many open pages cost no more than one. A colleague who joins
 * can take a minute to appear. Whoever leaves is out at once, because every request asks about its own person,
 * and gets nothing new, because every change asks about the members it names.
 */
const FRESH = 60_000;

/** One per process. */
export function accessDirectories(db: Database, people: People) {
  const reads = new Map<string, { at: number; done: Promise<void> }>();

  async function ask(principals: Principal[], offset = 0) {
    const answers = await people.call("members", {
      principals,
      ...(offset && { offset }),
    });
    return principals.map((principal, i) => {
      const answer = answers[i];
      if (answer?.principal !== principal)
        throw new CrmError("unavailable", "Agent Access gave no members.");
      return answer;
    });
  }

  return (organization: string) => {
    const rows = db.of(organization);

    const names = (persons?: string[]) =>
      rows.read((rows) => new Members(rows).names(persons));

    /** Stores what changed. Almost always nothing did, and then no request waits for others that write. */
    async function store(
      known: Map<string, string>,
      present: Map<string, Person>,
      left: string[],
    ) {
      const arrived = [...present.values()].filter(
        ({ id, name }) => known.get(id) !== name,
      );
      if (!arrived.length && !left.length) return;
      await rows.write(async (rows) => {
        const members = new Members(rows);
        await members.arrived(arrived);
        await members.left(left);
      });
    }

    async function follow(persons: string[]) {
      const present = new Map<string, Person>();
      for (let at = 0; at < persons.length; at += MOST_ASKED) {
        const asked = persons.slice(at, at + MOST_ASKED);
        const answers = await ask(
          asked.map((id): Principal => `member:${organization}:${id}`),
        );
        for (const person of answers.flatMap((answer) => answer.people))
          present.set(person.id, person);
      }
      const known = await names(persons);
      const left = [...known.keys()].filter((id) => !present.has(id));
      await store(known, present, left);
    }

    async function followAll() {
      // Before the question, so that nobody who comes while it is answered seems to have left.
      const known = await names();
      const present = new Map<string, Person>();
      for (;;) {
        const before = present.size;
        const [page] = await ask([`organization:${organization}`], before);
        for (const person of page?.people ?? []) present.set(person.id, person);
        const complete = !page?.more;
        if (!complete && present.size > before) continue;
        // Somebody who is missing from a part of the list may well be there.
        const left = complete
          ? [...known.keys()].filter((id) => !present.has(id))
          : [];
        return store(known, present, left);
      }
    }

    const directory: Directory = {
      async check(ids) {
        if (!ids.length) return;
        const persons = await rows.read((rows) =>
          new Members(rows).persons(ids),
        );
        if (persons.length) await follow(persons);
      },
      async readAll() {
        const last = reads.get(organization);
        if (last && Date.now() - last.at < FRESH) return last.done;
        const done = followAll();
        reads.set(organization, { at: Date.now(), done });
        await done.catch((error) => {
          reads.delete(organization);
          throw error;
        });
      },
    };
    return {
      directory,
      /**
       * The member that a person is now. It asks every time, because Agent Access can remember an identity from
       * a minute before the person left.
       */
      async memberOf(person: string): Promise<string> {
        await follow([person]);
        const id = await rows.read((rows) =>
          new Members(rows).ofPerson(person),
        );
        return id ?? refuse("forbidden", OUTSIDE);
      },
    };
  };
}
export const OUTSIDE =
  "Choose an organization in Agent Access that you belong to.";
